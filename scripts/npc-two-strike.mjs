/**
 * #2272: an NPC's two-Strike ability with a rider while its stance is live: Irabel of Eiseth's Flurry of Blows (pf2e 8.7.2, The Dead God's
 * Hand bestiary, level 3). Text: "Frequency once per round. Irabel makes two fist Strikes. If both hit the same creature, combine the damage
 * for the purpose of resistances and weaknesses. Apply her multiple attack penalty to the Strikes normally." and, from her Asp Stance, "When
 * she targets the same creature with two Strikes from her Flurry of Blows, if both Strikes hit, the target becomes Sickened 1 from the pain."
 *
 * The reviewed table (data/npc-two-strike-abilities.json) pins each item to its text by `descriptionHash`; a changed text disables its
 * entry. This file holds the table's validator, loader and matcher, the pure rules (both Strikes hit; the stance effect is live) and the
 * offer and executor. The Strikes themselves, their combined damage and the Stunning Blows hook are the core's `executeTwoUnarmedStrikes`
 * (#1718), which the player-side Flurry shares; it reaches this file as `core.executeTwoUnarmedStrikes` (#2388: this module never imports
 * the combat core). `core`: detectableOpponents(combat, combatant), hasLineOfSight(combat, a, b), chebyshevSquares(a, b, gridSize),
 * unarmedStrikeActionFor(actor, squares, gridFeet), isAbilityRecharged(combat, id, slug), setAbilityRecharge(combat, id, slug, formula),
 * actionItemSlug(item), featGatingTraits(item), executeTwoUnarmedStrikes(combat, combatant, item, descriptor, target) and
 * applyConditionWithReactions(combat, target, condition, { source }).
 */
import { nearestSquares, anySegmentSees } from "./troop-reach.mjs"; // #4441
import { descriptionHash } from "./npc-prose-table.mjs";
import { effectIsLinked } from "./linked-effect.mjs";
import { runTwoStrikeSave, SAVE_GATES } from "./npc-two-strike-save.mjs"; // #2379

const MODULE_ID = "pf2e-dungeon-crawl";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const EFFECT_UUID_RE = /^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/;
const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function riderProblems(r) {
  const p = [];
  if (!isObj(r)) return ["stanceRider must be an object"];
  noExtra(r, ["effectUuid", "effectName", "condition", "value"], "stanceRider", p);
  if (!EFFECT_UUID_RE.test(String(r.effectUuid))) p.push("stanceRider: effectUuid must be a Compendium.pf2e.bestiary-effects item link by id");
  if (!isStr(r.effectName)) p.push("stanceRider: effectName required");
  if (r.condition !== "sickened") p.push("stanceRider: condition must be sickened");
  if (r.value !== 1) p.push("stanceRider: value must be 1");
  return p;
}

/** #2379: the optional save block (Stunning Flurry, Aging Strikes): `save`, `when` and exactly one of `degrees` / `agingStacks`. */
function saveProblems(e) {
  const p = [];
  const has = ["save", "degrees", "when", "agingStacks"].filter((k) => e[k] !== undefined);
  if (!has.length) return p;
  if (e.save === undefined || e.when === undefined) return ["save and when go together with degrees or agingStacks"];
  if (!isObj(e.save) || !["fortitude", "reflex", "will"].includes(e.save.type) || !(Number.isInteger(e.save.dc) && e.save.dc > 0) || !Array.isArray(e.save.traits) || !e.save.traits.every(isStr)) p.push("save must be { type, dc, traits }");
  else noExtra(e.save, ["type", "dc", "traits"], "save", p);
  if (!SAVE_GATES.includes(e.when)) p.push(`when must be one of ${SAVE_GATES.join("/")}`);
  if ((e.degrees === undefined) === (e.agingStacks === undefined)) p.push("exactly one of degrees and agingStacks");
  if (e.degrees !== undefined) {
    if (!isObj(e.degrees) || !["criticalSuccess", "success", "failure", "criticalFailure"].every((d) => isObj(e.degrees[d]))) p.push("degrees must hold all four degrees");
    else for (const d of Object.keys(e.degrees)) {
      noExtra(e.degrees[d], ["none", "conditions", "immuneSeconds"], `degrees.${d}`, p);
      if (!Array.isArray(e.degrees[d].conditions)) p.push(`degrees.${d}.conditions must be a list`);
    }
  }
  if (e.agingStacks !== undefined) {
    const a = e.agingStacks;
    if (!isObj(a) || a.failure !== 1 || a.criticalFailure !== 2 || !(Number.isInteger(a.max) && a.max > 0)) p.push("agingStacks must be { failure: 1, criticalFailure: 2, max }");
    else noExtra(a, ["failure", "criticalFailure", "max"], "agingStacks", p);
  }
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "strikes", "strikeFilter", "combineDamage", "stanceRider", "heldBy", "save", "degrees", "when", "agingStacks", "limitations", "reviewer", "fixture"], "entry", p);
  if (!/^two-strike\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be two-strike|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be an integer 1-3");
  if (e.strikes !== 2) p.push("strikes must be 2 (the text makes two Strikes)");
  if (e.strikeFilter !== "unarmed-melee") p.push("strikeFilter must be unarmed-melee");
  if (typeof e.combineDamage !== "boolean") p.push("combineDamage must be true or false (does the text combine the damage?)");
  if (e.stanceRider !== undefined) p.push(...riderProblems(e.stanceRider));
  if (e.stanceRider !== undefined && e.combineDamage !== true) p.push("a stanceRider entry combines the damage (combineDamage true)");
  p.push(...saveProblems(e));
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.length && e.limitations.every(isStr))) p.push("limitations must be a non-empty list of strings");
  if (e.heldBy !== undefined && !(Array.isArray(e.heldBy) && e.heldBy.length && e.heldBy.every(isStr))) p.push("heldBy must be a non-empty list of actor names");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load.
 * Mirrors data/schema/npc-two-strike-abilities.schema.json. */
export function validateTwoStrikeTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (keys.has(e.key)) return problems.push(`${where}: duplicate key`);
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    keys.add(e.key);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadTwoStrikeTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-two-strike-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateTwoStrikeTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2272: skipping two-strike table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2272: two-strike table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadTwoStrikeTable` has resolved. */
export function getTwoStrikeTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setTwoStrikeTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function twoStrikeEntryFor(item, table = getTwoStrikeTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

const HITS = new Set(["success", "criticalSuccess"]);

/** "If both Strikes hit": exactly two Strikes were made (the second is not made once the first defeats the target) and both hit. */
export function bothHitSameTarget(outcomes) {
  return Array.isArray(outcomes) && outcomes.length === 2 && outcomes.every((o) => HITS.has(o));
}

/** Whether the rider's stance effect is on the creature: `effects` (its effect items, an array or a live collection) holds one whose
 * compendium source is the rider's `effectUuid` (live: `sourceId` / `_stats.compendiumSource`) or that carries the pack effect's own name
 * (the module's copy keeps it). The Monk feat's own stance effect is a different effect and never matches. */
export function stanceRiderLive(effects, rider) {
  if (!rider) return false;
  try {
    return Array.from(effects ?? []).some((e) => effectIsLinked(e, rider.effectUuid, rider.effectName));
  } catch {
    return false;
  }
}

/** Whether `item` may be used now by `combatant`: its use counter is not spent (a once-per-round counter is never restored, so that frequency
 * is the module's one-round recharge instead, as for the gated self abilities) and it is recharged. */
function usableNow(combat, combatant, item, core) {
  const freq = item.system?.frequency;
  if (typeof freq?.value === "number" && freq.value <= 0 && freq.per !== "round") return false;
  return core.isAbilityRecharged(combat, combatant.id, core.actionItemSlug(item));
}

/** The foes `combatant` can make `item`'s Strikes against now: not defeated, in sight, within reach of a ready unarmed melee Strike. */
function targetsInReach(combat, combatant, core) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  return (core.detectableOpponents(combat, combatant) ?? []).filter((foe) => {
    if (!foe?.token || foe.isDefeated) return false;
    const seesToward = (a, b) => core.hasLineOfSight(combat, a, b);
    if (!anySegmentSees(combatant, foe, seesToward)) return false; // #4441: the nearest segment on each end
    return !!core.unarmedStrikeActionFor(combatant.actor, nearestSquares(combatant, foe, gridSize, core.chebyshevSquares, seesToward), gridFeet);
  });
}

/** The npcSelf vocabulary entries `item` offers `combatant` (one per foe in reach), for computeNpcSelfEntries. */
export function twoStrikeEntries(combat, combatant, item, entry, actionsRemaining, core) {
  try {
    if (entry.cost > actionsRemaining || !usableNow(combat, combatant, item, core)) return [];
    const rider = entry.stanceRider && stanceRiderLive(combatant.actor?.itemTypes?.effect, entry.stanceRider) ? `; Sickened ${entry.stanceRider.value} if both hit` : "";
    return targetsInReach(combat, combatant, core).map((foe) => ({
      itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: "twoStrike", cost: entry.cost, traits: core.featGatingTraits(item),
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId: foe.id, affectedIds: [foe.id],
      afterStrike: true, // its Strikes make the target hostile (antagonize) and count toward the MAP, as for Defensive Slam
      summary: `${item.name} (${entry.cost} action): two unarmed Strikes at ${foe.name ?? foe.actor?.name ?? foe.id}, damage combined${rider}`,
    }));
  } catch (err) {
    console.warn(`${MODULE_ID} | #2272: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * Runs the reviewed two-Strike ability: everything is re-read now and a use that no longer holds returns `{ performed: false }` with
 * nothing spent. The Strikes, the MAP and the combined damage are the core's `executeTwoUnarmedStrikes`. Afterwards the one-round recharge is
 * recorded, and when both Strikes hit and the stance effect is on the creature the target gains the rider's condition.
 */
export async function executeNpcTwoStrike(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  const entry = twoStrikeEntryFor(item);
  if (!entry || !usableNow(combat, combatant, item, core)) return noop;
  const target = targetsInReach(combat, combatant, core).find((foe) => foe.id === candidate?.targetId);
  if (!target) return noop;
  const result = await core.executeTwoUnarmedStrikes(combat, combatant, item, { shape: "twoUnarmedStrikes", params: { count: entry.strikes, combine: entry.combineDamage } }, target);
  if (!result?.performed) return result ?? noop;
  try {
    await core.setAbilityRecharge(combat, combatant.id, core.actionItemSlug(item), "1"); // once per round: back next round
  } catch (err) {
    console.warn(`${MODULE_ID} | #2272: recording ${item.name}'s recharge failed:`, err?.message ?? err);
  }
  if (entry.save) { // #2379: Stunning Flurry, Aging Strikes
    const saved = await runTwoStrikeSave({ combat, combatant, item, entry, target, result }, core);
    return { ...result, ...(saved.text ? { text: `${result.text}; ${saved.text}` } : {}), ...(saved.gmNote ? { gmNote: [result.gmNote, saved.gmNote].filter(Boolean).join("\n") } : {}) };
  }
  const rider = entry.stanceRider;
  if (!rider || !bothHitSameTarget(result.strikeOutcomes) || target.isDefeated || !stanceRiderLive(combatant.actor?.itemTypes?.effect, rider)) return result;
  try {
    const applied = await core.applyConditionWithReactions(combat, target, { slug: rider.condition, value: rider.value, durationSeconds: null, sourceFamily: "aspStance" }, { source: combatant });
    if (applied !== true) return result; // already that bad (or worse), or a reaction negated it: nothing to report
    const label = `${rider.condition[0].toUpperCase()}${rider.condition.slice(1)} ${rider.value}`;
    return { ...result, text: `${result.text}; ${target.name ?? target.id} is ${label} from the pain` };
  } catch (err) {
    console.error(`${MODULE_ID} | #2272: applying ${item.name}'s rider failed:`, err?.message ?? err);
    return { ...result, gmNote: [result.gmNote, `${item.name}: could not apply ${rider.condition} ${rider.value} to ${target.name ?? target.id} (${err?.message}); apply it by hand`].filter(Boolean).join("\n") };
  }
}
