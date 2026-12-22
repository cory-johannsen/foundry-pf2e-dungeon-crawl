/**
 * #2023: the NPC grabbed-creature save abilities (Take Root, Crush Chitin, Suck Innards); #2367 adds the Blood Drain family
 * (`bloodDrain`: an optional save, a temp-HP rider and Drained until healed, run by npc-blood-drain-apply.mjs). The pure part: the
 * reviewed table (data/npc-grab-save-abilities.json) pinned per item by `descriptionHash`, its validator, loader
 * and matcher, and the offer rule. No Foundry imports; the executor is npc-grab-save-apply.mjs and the wiring is
 * in dungeon-combat.mjs. Shaped like npc-drain.mjs (#1684), whose `drainStep` the executor reuses.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { isWilling } from "./willing-signal.mjs"; // #3244
import { VARIANT_ABILITIES, variantProblems, variantMatches, variantTargets, describeVariantOffer } from "./npc-drain-variants.mjs"; // #2369
import { GRASP_ABILITY, graspProblems, graspMatches, graspTargets, describeGraspOffer } from "./smothering-grasp.mjs"; // #2371
import { GNAW_ABILITY, gnawProblems, gnawMatches, gnawTargets, describeGnawOffer } from "./npc-gnaw.mjs"; // #2730
import { HELD_HEAL_ABILITY, heldHealProblems, heldHealMatches, heldHealTargets, describeHeldHealOffer } from "./npc-held-heal.mjs"; // #3041
import { hasQuickenedBy } from "./quickened-minute.mjs"; // #2739
import { FOLLOWUP_ABILITY, followupProblems, followupMatches, followupTargets, describeFollowupOffer } from "./last-strike-followups.mjs"; // #2792, #2794, #2795
import { REFLECTION_ABILITY, reflectionProblems, reflectionMatches, reflectionTargets, describeReflectionOffer } from "./mortal-reflection.mjs"; // #2372
import { DEATH_GRIP_ABILITY, DEVOUR_LIFE_ABILITY, CURSE_ABILITIES, curseProblems, curseMatches, curseTargets, describeCurseOffer } from "./curse-abilities.mjs"; // #2763

import { BORE_ABILITY, boreProblems, boreMatches, boreTargets, describeBoreOffer } from "./bore-into-brain.mjs"; // #2764
import { SIPHON_MIND_ABILITY, siphonMindProblems, siphonMindMatches, siphonMindTargets, describeSiphonMindOffer } from "./siphon-mind.mjs"; // #3377
import { PERSISTENT_SIPHON_ABILITY, siphonProblems, siphonMatches, siphonTargets, describeSiphonOffer } from "./persistent-siphon.mjs"; // #3600
import { TISSUE_SIPHON_ABILITY, tissueSiphonProblems, tissueSiphonMatches, tissueSiphonTargets, describeTissueSiphonOffer } from "./tissue-siphon.mjs"; // #3377
import { CARD_ABILITY, cardProblems, cardMatches, cardTargets, describeCardOffer } from "./willing-card-abilities.mjs"; // #3377

const MODULE_ID = "pf2e-dungeon-crawl";

export const ABILITIES = Object.freeze(["takeRoot", "crushChitin", "suckInnards", "bloodDrain", GRASP_ABILITY, REFLECTION_ABILITY, GNAW_ABILITY, FOLLOWUP_ABILITY, HELD_HEAL_ABILITY, DEATH_GRIP_ABILITY, DEVOUR_LIFE_ABILITY, BORE_ABILITY, SIPHON_MIND_ABILITY, TISSUE_SIPHON_ABILITY, CARD_ABILITY, PERSISTENT_SIPHON_ABILITY]);
export const REQUIRES = Object.freeze(["heldGrabbedOrRestrained", "grabbedParalyzedRestrainedUnconsciousOrWilling", "heldGrabbed", "lastStrike", "attachedTo", "swarmingBites"]);
export const FAIL_CONDITIONS = Object.freeze(["drained", "enfeebled"]);
/** #2367: how a Blood Drain entry gives the user temporary Hit Points. */
export const TEMP_HP_WHEN = Object.freeze(["always", "targetTraits", "healExcess"]);
/** #2367: the requirements a bloodDrain entry may carry (the held-target ones; never the wider Suck Innards list). */
export const BLOOD_DRAIN_REQUIRES = Object.freeze(["heldGrabbedOrRestrained", "heldGrabbed", "lastStrike", "attachedTo", "swarmingBites"]); // #2738: attachedTo is the creature this one is attached to (attach-record.mjs); #2799: swarmingBites is the Mandragora Swarm's trigger, an enemy taking damage from its own Swarming Bites (swarming-bites.mjs fires it; never offered on its own)
/** #2368: when the Drained until healed lands: only on a creature that took damage (the Void Zombie Blood Drain), or always (Feed on Blood). */
export const UNTIL_HEALED_WHEN = Object.freeze(["damaged", "always"]);

const cap = (str) => str.charAt(0).toUpperCase() + str.slice(1);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const DAMAGE_RE = /^\d+d\d+(?:\+\d+)?$/;

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (e.ability === GRASP_ABILITY) return graspProblems(e); // #2371
  if (e.ability === GNAW_ABILITY) return gnawProblems(e); // #2730
  if (e.ability === HELD_HEAL_ABILITY) return heldHealProblems(e); // #3041
  if (e.ability === BORE_ABILITY) return boreProblems(e); // #2764
  if (e.ability === SIPHON_MIND_ABILITY) return siphonMindProblems(e); // #3377
  if (e.ability === TISSUE_SIPHON_ABILITY) return tissueSiphonProblems(e); // #3377
  if (e.ability === PERSISTENT_SIPHON_ABILITY) return siphonProblems(e); // #3600
  if (e.ability === CARD_ABILITY) return cardProblems(e); // #3377
  if (CURSE_ABILITIES.includes(e.ability)) return curseProblems(e); // #2763
  if (e.ability === FOLLOWUP_ABILITY) return followupProblems(e); // #2792, #2794, #2795
  if (e.ability === REFLECTION_ABILITY) return reflectionProblems(e); // #2372
  if (VARIANT_ABILITIES.includes(e.ability)) return variantProblems(e); // #2369
  noExtra(e, ["key", "ability", "name", "descriptionHash", "requires", "save", "dc", "damage", "onFail", "healOnFail", "healAtDamage", "bypass", "acPenaltyOnFail", "tempHp", "untilHealed", "livingTarget", "lastStrike", "bloodTarget", "selfHeal", "condition", "quickenedMinute", "limitations", "reviewer", "fixture"], "entry", p);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (!ABILITIES.includes(e.ability)) p.push(`ability must be one of ${ABILITIES.join("/")}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!REQUIRES.includes(e.requires)) p.push(`requires must be one of ${REQUIRES.join("/")}`);
  // #2367: a Blood Drain text may have no save; then save and dc are both absent. Every other ability has both.
  const optionalSave = e.ability === "bloodDrain";
  if (optionalSave && (e.save === undefined) !== (e.dc === undefined)) p.push("save and dc must both be present or both absent");
  else if (!optionalSave || e.save !== undefined) {
    if (e.save !== "fortitude") p.push("save must be fortitude");
    if (!posInt(e.dc)) p.push("dc must be a positive integer");
  }
  const d = e.damage;
  // #2368: Feed on Blood deals no damage (it heals the user); only a bloodDrain with a selfHeal may leave damage out.
  if (d === undefined && e.ability === "bloodDrain" && (e.selfHeal !== undefined || e.quickenedMinute !== undefined)) { /* no damage by design */ }
  else if (!isObj(d) || !DAMAGE_RE.test(String(d.formula)) || !isStr(d.type)) p.push("damage must be { formula, type }");
  else noExtra(d, ["formula", "type"], "damage", p);
  if (e.onFail !== undefined) {
    const f = e.onFail;
    if (!isObj(f)) p.push("onFail must be an object");
    else {
      noExtra(f, ["conditionSlug", "start", "killAt"], "onFail", p);
      if (!FAIL_CONDITIONS.includes(f.conditionSlug)) p.push(`onFail.conditionSlug must be one of ${FAIL_CONDITIONS.join("/")}`);
      if (!posInt(f.start)) p.push("onFail.start must be a positive integer");
      if (!posInt(f.killAt)) p.push("onFail.killAt must be a positive integer");
    }
  }
  if (e.healOnFail !== undefined && !posInt(e.healOnFail)) p.push("healOnFail must be a positive integer");
  if (e.healAtDamage !== undefined) {
    const h = e.healAtDamage;
    if (!isObj(h)) p.push("healAtDamage must be an object");
    else {
      noExtra(h, ["threshold", "amount"], "healAtDamage", p);
      if (!posInt(h.threshold) || !posInt(h.amount)) p.push("healAtDamage needs a positive threshold and amount");
    }
  }
  if (e.bypass !== undefined) {
    if (!isObj(e.bypass) || !posInt(e.bypass.amount)) p.push("bypass must be { amount } with a positive integer");
    else noExtra(e.bypass, ["amount"], "bypass", p);
  }
  if (e.acPenaltyOnFail !== undefined) {
    const a = e.acPenaltyOnFail;
    if (!isObj(a)) p.push("acPenaltyOnFail must be an object");
    else {
      noExtra(a, ["value", "rounds", "effectUuid"], "acPenaltyOnFail", p);
      if (!(Number.isInteger(a.value) && a.value < 0)) p.push("acPenaltyOnFail.value must be a negative integer");
      if (!posInt(a.rounds)) p.push("acPenaltyOnFail.rounds must be a positive integer");
      if (!/^Compendium\.[\w.-]+\.Item\.[A-Za-z0-9]+$/.test(String(a.effectUuid))) p.push("acPenaltyOnFail.effectUuid must be a compendium Item uuid");
    }
  }
  if (e.tempHp !== undefined) {
    const t = e.tempHp;
    if (!isObj(t)) p.push("tempHp must be an object");
    else if (!TEMP_HP_WHEN.includes(t.when)) p.push(`tempHp.when must be one of ${TEMP_HP_WHEN.join("/")}`);
    else if (t.when === "always") noExtra(t, ["when"], "tempHp", p);
    else if (t.when === "targetTraits") {
      noExtra(t, ["when", "traits"], "tempHp", p);
      if (!Array.isArray(t.traits) || !t.traits.length || !t.traits.every((x) => /^[a-z-]+$/.test(String(x)))) p.push("tempHp.traits must be a non-empty array of trait slugs");
    } else {
      noExtra(t, ["when", "heal"], "tempHp", p);
      if (!posInt(t.heal)) p.push("tempHp.heal must be a positive integer");
    }
  }
  if (e.untilHealed !== undefined) {
    const u = e.untilHealed;
    if (!isObj(u)) p.push("untilHealed must be an object");
    else {
      noExtra(u, ["conditionSlug", "value", "when"], "untilHealed", p);
      if (u.when !== undefined && !UNTIL_HEALED_WHEN.includes(u.when)) p.push(`untilHealed.when must be one of ${UNTIL_HEALED_WHEN.join("/")}`);
      if (u.conditionSlug !== "drained") p.push("untilHealed.conditionSlug must be drained");
      if (u.value !== 1 && u.value !== 2) p.push("untilHealed.value must be 1 or 2");
    }
  }
  if (e.livingTarget !== undefined && e.livingTarget !== true) p.push("livingTarget must be true when present");
  // #2368: the previous-action requirement and what hangs off it.
  if (e.lastStrike !== undefined) {
    if (!isObj(e.lastStrike) || !isStr(e.lastStrike.limb)) p.push("lastStrike must be { limb }");
    else noExtra(e.lastStrike, ["limb"], "lastStrike", p);
  }
  if ((e.requires === "lastStrike") !== (e.lastStrike !== undefined)) p.push("lastStrike is required by, and only by, requires lastStrike");
  if (e.bloodTarget !== undefined && (e.bloodTarget !== true || e.requires !== "lastStrike")) p.push("bloodTarget must be true and only on a lastStrike entry");
  if (e.selfHeal !== undefined) {
    if (!isObj(e.selfHeal) || !posInt(e.selfHeal.amount)) p.push("selfHeal must be { amount } with a positive integer");
    else noExtra(e.selfHeal, ["amount"], "selfHeal", p);
  }
  if (e.condition !== undefined) {
    const c = e.condition;
    if (!isObj(c)) p.push("condition must be an object");
    else {
      noExtra(c, ["slug", "value"], "condition", p);
      if (c.slug !== "drained") p.push("condition.slug must be drained");
      if (c.value !== 1 && c.value !== 2) p.push("condition.value must be 1 or 2");
    }
  }
  // #2739: "gains the Quickened condition for 1 minute and can use the extra action only for Strike and Stride": the one shape the module runs.
  if (e.quickenedMinute !== undefined) {
    const q = e.quickenedMinute;
    if (e.ability !== "bloodDrain") p.push("quickenedMinute is only for bloodDrain");
    if (!isObj(q)) p.push("quickenedMinute must be an object");
    else {
      noExtra(q, ["restrictTo", "minutes"], "quickenedMinute", p);
      if (!(Array.isArray(q.restrictTo) && q.restrictTo.length === 2 && q.restrictTo[0] === "strike" && q.restrictTo[1] === "stride")) p.push('quickenedMinute.restrictTo must be ["strike","stride"]');
      if (q.minutes !== 1) p.push("quickenedMinute.minutes must be 1");
    }
    if (e.requires !== "heldGrabbed") p.push("quickenedMinute requires heldGrabbed");
    if (e.untilHealed?.when !== "always") p.push('quickenedMinute needs untilHealed.when "always" (no damage to gate on)');
    for (const k of ["save", "dc", "damage", "tempHp", "selfHeal", "condition"]) if (e[k] !== undefined) p.push(`quickenedMinute has no ${k}`);
  }
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  // Each ability has the riders its text gives, no more and no fewer.
  if (e.ability === "bloodDrain") {
    if ((e.untilHealed === undefined) === (e.condition === undefined)) p.push("bloodDrain needs exactly one of untilHealed (until healed) or condition (the plain condition)");
    if (e.requires === "lastStrike" && e.save !== undefined) p.push("a lastStrike bloodDrain has no save");
    if (e.requires === "attachedTo" && e.save !== undefined) p.push("an attachedTo bloodDrain has no save"); // #2738
    if (e.requires === "swarmingBites" && (e.save !== undefined || e.tempHp === undefined || e.untilHealed === undefined)) p.push("a swarmingBites bloodDrain has no save and needs its tempHp and untilHealed"); // #2799
    if (!BLOOD_DRAIN_REQUIRES.includes(e.requires)) p.push(`bloodDrain requires one of ${BLOOD_DRAIN_REQUIRES.join("/")}`);
    for (const k of ["onFail", "healOnFail", "healAtDamage", "bypass", "acPenaltyOnFail"]) if (e[k] !== undefined) p.push(`bloodDrain has no ${k}`);
  } else {
    for (const k of ["tempHp", "untilHealed", "livingTarget", "selfHeal", "condition"]) if (e[k] !== undefined) p.push(`${k} is only for bloodDrain`);
    if (e.requires === "heldGrabbed" || e.requires === "lastStrike" || e.requires === "attachedTo" || e.requires === "swarmingBites") p.push(`${e.requires} is only for bloodDrain`);
  }
  if (e.ability === "takeRoot") {
    if (e.onFail === undefined || e.healOnFail === undefined) p.push("takeRoot needs onFail and healOnFail");
    if (e.requires !== "heldGrabbedOrRestrained") p.push("takeRoot requires heldGrabbedOrRestrained");
  }
  if (e.ability === "crushChitin") {
    if (e.bypass === undefined || e.acPenaltyOnFail === undefined) p.push("crushChitin needs bypass and acPenaltyOnFail");
    if (e.requires !== "heldGrabbedOrRestrained") p.push("crushChitin requires heldGrabbedOrRestrained");
  }
  if (e.ability === "suckInnards") {
    if (e.healAtDamage === undefined) p.push("suckInnards needs healAtDamage");
    if (e.requires !== "grabbedParalyzedRestrainedUnconsciousOrWilling") p.push("suckInnards requires the wider target list");
  }
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateGrabSaveTable(raw) {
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
export async function loadGrabSaveTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-grab-save-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateGrabSaveTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2023: skipping grab-save table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2023: grab-save table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadGrabSaveTable` has resolved. */
export function getGrabSaveTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setGrabSaveTable(entries) {
  TABLE_CACHE = entries;
}

const CHECK_RE = /@Check\[fortitude\|dc:(\d+)\|basic\]/;
const HEAL_ENRICHER_RE = /@Damage\[(\d+)\[healing\]\]/;
const DAMAGE_ENRICHER_RE = /@Damage\[\(?(\d+d\d+(?:\+\d+)?)\)?\[([a-z]+)\]\]/;

/**
 * The entry whose name and description hash both match `item`, and whose DC and damage equal the numbers the
 * item's own `@Check` and first `@Damage` enrichers carry; null otherwise (a changed number drops the entry).
 */
export function grabSaveEntryFor(item, table = getGrabSaveTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const html = String(item.system?.description?.value ?? "");
  const hash = descriptionHash(html);
  const entry = table.find((e) => e.name === item.name && e.descriptionHash === hash);
  if (!entry) return null;
  if (entry.ability === GRASP_ABILITY) return graspMatches(item, entry) ? entry : null; // #2371
  if (entry.ability === GNAW_ABILITY) return gnawMatches(item, entry) ? entry : null; // #2730
  if (entry.ability === HELD_HEAL_ABILITY) return heldHealMatches(item, entry) ? entry : null; // #3041
  if (entry.ability === BORE_ABILITY) return boreMatches(item, entry) ? entry : null; // #2764
  if (entry.ability === SIPHON_MIND_ABILITY) return siphonMindMatches(item, entry) ? entry : null; // #3377
  if (entry.ability === TISSUE_SIPHON_ABILITY) return tissueSiphonMatches(item, entry) ? entry : null; // #3377
  if (entry.ability === PERSISTENT_SIPHON_ABILITY) return siphonMatches(item, entry) ? entry : null; // #3600
  if (entry.ability === CARD_ABILITY) return cardMatches(item, entry) ? entry : null; // #3377
  if (CURSE_ABILITIES.includes(entry.ability)) return curseMatches(item, entry) ? entry : null; // #2763
  if (entry.ability === FOLLOWUP_ABILITY) return followupMatches(item, entry) ? entry : null; // #2792, #2794, #2795
  if (entry.ability === REFLECTION_ABILITY) return reflectionMatches(item, entry) ? entry : null; // #2372
  if (VARIANT_ABILITIES.includes(entry.ability)) return variantMatches(item, entry) ? entry : null; // #2369
  const dc = html.match(CHECK_RE);
  const dmg = html.match(DAMAGE_ENRICHER_RE);
  // #2368: a damage-free entry (Feed on Blood) must carry no damage enricher, and its self heal must be the item's own `@Damage[N[healing]]`.
  if (!entry.damage) {
    if (dmg) return null;
    const heal = html.match(HEAL_ENRICHER_RE);
    // #2739: Suck Blood / Chupar have neither damage nor healing in the text (the hash pins it), so no self heal is checked.
    if (!entry.quickenedMinute && (!entry.selfHeal || !heal || Number(heal[1]) !== entry.selfHeal.amount)) return null;
  }
  // #2367: an entry with no save must carry no basic Fortitude check in its text either.
  if (entry.dc === undefined ? dc : !dc || Number(dc[1]) !== entry.dc) return null;
  if (entry.damage && (!dmg || dmg[1] !== entry.damage.formula || dmg[2] !== entry.damage.type)) return null;
  return entry;
}

const HELD_CONDITIONS = Object.freeze(["grabbed", "restrained"]);
const WIDE_CONDITIONS = Object.freeze(["grabbed", "paralyzed", "restrained", "unconscious"]);

/**
 * The creatures `combatant` can use the reviewed ability `entry` on right now (#2023). `pool` is the candidate
 * combatants (the caller passes the user's opponents: a willing or allied creature is never drained, as in
 * #1684). `deps`: `heldIds(combatant) -> id[]` (the creatures the user really holds, from the live grab
 * record), `hasCondition(actor, slug) -> boolean`, `inReach(combatant, target) -> boolean`.
 *
 * `heldGrabbedOrRestrained` (Take Root, Crush Chitin): the target must be held by THIS user and still carry
 * Grabbed or Restrained; a creature Grabbed by someone else, or whose holder is unreadable, is excluded.
 * `grabbedParalyzedRestrainedUnconsciousOrWilling` (Suck Innards): any creature that is Grabbed, Paralyzed,
 * Restrained or Unconscious, held by anyone.
 */
export function grabSaveTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool)) return [];
  if (entry.requires === "swarmingBites") return []; // #2799: a trigger fired by the swarm's own Swarming Bites (swarming-bites.mjs), never a candidate of its own
  if (entry.ability === GRASP_ABILITY) return graspTargets({ combatant, entry, pool, deps }); // #2371
  if (entry.ability === GNAW_ABILITY) return gnawTargets({ combatant, entry, pool, deps }); // #2730
  if (entry.ability === HELD_HEAL_ABILITY) return heldHealTargets({ combatant, entry, pool, deps }); // #3041
  if (entry.ability === BORE_ABILITY) return boreTargets({ combatant, entry, pool, deps }); // #2764
  if (entry.ability === SIPHON_MIND_ABILITY) return siphonMindTargets({ combatant, entry, pool, deps }); // #3377
  if (entry.ability === TISSUE_SIPHON_ABILITY) return tissueSiphonTargets({ combatant, entry, pool, deps }); // #3377
  if (entry.ability === PERSISTENT_SIPHON_ABILITY) return siphonTargets({ combatant, entry, pool, deps }); // #3600
  if (entry.ability === CARD_ABILITY) return cardTargets({ combatant, entry, pool, deps }); // #3377
  if (CURSE_ABILITIES.includes(entry.ability)) return curseTargets({ combatant, entry, pool, deps }); // #2763
  if (entry.ability === FOLLOWUP_ABILITY) return followupTargets({ combatant, entry, pool, deps }); // #2792, #2794, #2795
  if (entry.ability === REFLECTION_ABILITY) return reflectionTargets({ combatant, entry, pool, deps }); // #2372
  if (VARIANT_ABILITIES.includes(entry.ability)) return variantTargets({ combatant, entry, pool, deps }); // #2369
  const heldRule = entry.requires === "heldGrabbedOrRestrained" || entry.requires === "heldGrabbed";
  // Per target, never "the" captive: a grabber may hold several creatures (#1865), so the set is every id this user holds.
  const held = new Set(heldRule ? (typeof deps.heldIds === "function" ? deps.heldIds(combatant) : null) ?? [] : []);
  // #2368: "the previous action was a successful <limb> Strike against the target": the only candidate is the Strike's own target.
  // An unreadable previous action (no reader, a throwing one) offers nothing.
  let strikeTargetId = null;
  if (entry.requires === "lastStrike") {
    try {
      strikeTargetId = typeof deps.lastStrikeTarget === "function" ? deps.lastStrikeTarget(combatant, entry) ?? null : null;
    } catch {
      strikeTargetId = null;
    }
    if (strikeTargetId === null) return [];
  }
  let attachedId = null;
  if (entry.requires === "attachedTo") {
    try {
      attachedId = typeof deps.attachedHostId === "function" ? deps.attachedHostId(combatant) ?? null : null;
    } catch {
      attachedId = null;
    }
    if (attachedId === null) return [];
  }
  return pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (entry.requires === "lastStrike") {
      if (target.id !== strikeTargetId) return false;
      // "a target with blood" (the Giant Bloodseeker): a missing or throwing reader fails closed.
      if (entry.bloodTarget) {
        try {
          if (!(typeof deps.hasBlood === "function" && deps.hasBlood(target.actor) === true)) return false;
        } catch {
          return false;
        }
      }
    } else if (entry.requires === "attachedTo") {
      // #2738: "attached to a creature": only the creature this one is attached to right now (a stale record reads as none).
      if (attachedId === null || target.id !== attachedId) return false;
    } else if (heldRule) {
      if (!held.has(target.id)) return false;
      const slugs = entry.requires === "heldGrabbed" ? ["grabbed"] : HELD_CONDITIONS; // #2367: some texts say Grabbed only
      if (!slugs.some((slug) => deps.hasCondition(target.actor, slug))) return false;
    } else if (!WIDE_CONDITIONS.some((slug) => deps.hasCondition(target.actor, slug)) && !isWilling(target.actor)) return false; // #3244: Suck Innards says "or willing"
    // #2367: "a living creature" (the Monster Core 2 Giant Leech); a missing or throwing reader fails closed.
    if (entry.livingTarget && !(typeof deps.isLiving === "function" && deps.isLiving(target.actor) === true)) return false;
    // #2739: "can't Suck Blood again while it is quickened in this way": not while the user carries the effect this ability made.
    if (entry.quickenedMinute && hasQuickenedBy(combatant.actor, entry.key)) return false;
    // #2367: "sets a value and does not raise it": a target already drained by this very source is not offered again.
    if (entry.untilHealed && typeof deps.alreadyDrained === "function" && deps.alreadyDrained(combatant, target, entry) === true) return false;
    return deps.inReach(combatant, target);
  });
}

/** The one-line summary the reasoning model sees for an offered grab-save ability. */
export function describeGrabSaveOffer(entry, targetName) {
  if (entry.ability === GRASP_ABILITY) return describeGraspOffer(entry, targetName); // #2371
  if (entry.ability === GNAW_ABILITY) return describeGnawOffer(entry, targetName); // #2730
  if (entry.ability === HELD_HEAL_ABILITY) return describeHeldHealOffer(entry, targetName); // #3041
  if (entry.ability === BORE_ABILITY) return describeBoreOffer(entry, targetName); // #2764
  if (entry.ability === SIPHON_MIND_ABILITY) return describeSiphonMindOffer(entry, targetName); // #3377
  if (entry.ability === TISSUE_SIPHON_ABILITY) return describeTissueSiphonOffer(entry, targetName); // #3377
  if (entry.ability === PERSISTENT_SIPHON_ABILITY) return describeSiphonOffer(entry, targetName); // #3600
  if (entry.ability === CARD_ABILITY) return describeCardOffer(entry, targetName); // #3377
  if (CURSE_ABILITIES.includes(entry.ability)) return describeCurseOffer(entry, targetName); // #2763
  if (entry.ability === FOLLOWUP_ABILITY) return describeFollowupOffer(entry, targetName); // #2792, #2794, #2795
  if (entry.ability === REFLECTION_ABILITY) return describeReflectionOffer(entry, targetName); // #2372
  if (VARIANT_ABILITIES.includes(entry.ability)) return describeVariantOffer(entry, targetName); // #2369
  const dmg = entry.damage ? `${entry.damage.formula} ${entry.damage.type} damage${entry.dc !== undefined ? ` (basic Fortitude DC ${entry.dc})` : ""}` : "";
  switch (entry.ability) {
    case "bloodDrain": {
      const t = entry.tempHp;
      const temp = !t ? "" : t.when === "always" ? "; the user gains temporary Hit Points equal to the damage"
        : t.when === "targetTraits" ? `; if the target is one of (${t.traits.join(", ")}) the user gains temporary Hit Points equal to the damage`
          : `; the user regains ${t.heal} HP, the excess as temporary Hit Points`;
      const follows = entry.lastStrike ? ` (as the follow-up to its successful ${entry.lastStrike.limb} Strike)` : entry.requires === "swarmingBites" ? " (as the follow-up to its own Swarming Bites damaging it)" : "";
      const heal = entry.selfHeal ? `; the user regains ${entry.selfHeal.amount} HP` : "";
      const quick = entry.quickenedMinute ? `; the user is Quickened for ${entry.quickenedMinute.minutes} minute (${entry.quickenedMinute.restrictTo.map(cap).join(" or ")} only)` : ""; // #2739
      const head = entry.damage ? `${targetName} takes ${dmg}${follows}` : `${targetName} is drained of blood${follows}`;
      const drained = entry.condition
        ? `it becomes Drained ${entry.condition.value}`
        : `${entry.untilHealed.when === "always" ? "" : "if damaged "}it is Drained ${entry.untilHealed.value} until it is healed`;
      return `${head}; ${drained}${heal}${temp}${quick}`;
    }
    case "takeRoot": {
      const cond = entry.onFail.conditionSlug.charAt(0).toUpperCase() + entry.onFail.conditionSlug.slice(1);
      return `${targetName} takes ${dmg}; on a failure it becomes ${cond} ${entry.onFail.start} (or the value rises by 1; at ${entry.onFail.killAt} it dies) and the user regains ${entry.healOnFail} HP`;
    }
    case "crushChitin":
      return `${targetName} takes ${dmg} that ignores the first ${entry.bypass.amount} of Hardness or physical resistance; on a failure it takes ${entry.acPenaltyOnFail.value} circumstance to AC for ${entry.acPenaltyOnFail.rounds} round`;
    default:
      return `${targetName} takes ${dmg}; if it takes at least ${entry.healAtDamage.threshold} damage the user regains ${entry.healAtDamage.amount} HP`;
  }
}

/**
 * #2367: the Blood Drain family texts the module deliberately does NOT run, each with its reason (pinned by hash against the
 * real pf2e 8.7.2 items by tests/npc-blood-drain-table.test.mjs, which trips if any of them ever matches an entry, and which
 * requires every Blood Drain / Vitality Drain / Blood Draining Bites in the packs to be an entry or listed here).
 */
export const BLOOD_DRAIN_LEFT_OUT = Object.freeze([
  { hash: "0a2e57272b2f16", name: "Feed on Blood", carriers: ["Void Zombie"], reason: "Already modeled by the event-history table (#1688: the previous action a successful feeding tendril Strike, the user regains 4 HP, the target Drained 1 until healed through the endsOnHealing flag); a second entry here would offer it twice (#2368 checked, and keeps the executor able to run such an entry)." },
  { hash: "1dee101cbaa912", name: "Vitality Drain", carriers: ["Skulltaker"], reason: "A Fortitude save (not a basic one) on a melee Strike hit that gives Drained 2 and a Doomed 1 rider, with no until-healed clause and no held target: a different ability." },
  { hash: "15ff33790249f8", name: "Blood Draining Bites", carriers: ["Brood Leech Swarm"], reason: "An area ability (every enemy in the swarm's space, a Reflex save) with venom, not a held-target drain." },
  { hash: "18c0590255cac0", name: "Blood Draining Bites", carriers: ["Bloodseeker Swarm"], reason: "An area ability (every creature in the swarm's space, a Reflex save) that gives Drained 1 with no until-healed clause." },
]);
