/**
 * #1759: the reviewed single-ally effect table (data/npc-ally-single-effects.json): buffs, temp HP and heals for
 * ONE chosen ally (Word of Heroism, Word of Caution, the four Commands, Sting of the Lash, Medic!, Damned
 * Restoration, Inspiring Display). Each entry is pinned per item by `descriptionHash` and by action count, and
 * produces the existing `allyEffectSingle` descriptor (#981) so resolveAllyBuffTargets, the vocabulary builder and
 * applyNpcAllyEffect carry it; the regex parser is untouched and the table wins by name and hash. Mirrors
 * npc-ally-area-table.mjs (#1758); its validation helpers are not exported, so the few shared ones are repeated here.
 *
 * Pure: no Foundry globals except `fetch` in the loader.
 */
import { warnHashMiss } from "./hash-gate-miss.mjs"; // #4163
import { descriptionHash } from "./npc-prose-table.mjs";
import { predicateProblems } from "./creature-events.mjs"; // #3356
import { EFFECT_IMMUNITY_TRAITS } from "./effect-trait-immunity.mjs"; // #3122

const MODULE_ID = "pf2e-dungeon-crawl";

/** Items deliberately without an entry, with the part of their text the linked effect or the entry's own fields
 * cannot express (the completeness rule). The regex parser models none of them (they are not plain buffs). */
export const LEFT_OUT = Object.freeze([
  { name: "Word of Vigor", reason: "the dragon can Sustain the regeneration once per round as a free action, which extends it past the 1-round Effect: Word of Vigor; no sustain model exists" },
  { name: "Vitality of Hell", reason: "a hazard's action (the Ritual Backlash hazard, not a creature the agent controls): 1d6 temporary HP read from an item badge, through an unlimited-duration Effect: Vitality of Hell" },
  { name: "Profane Gift", reason: "a persistent gift with a telepathic link, suggestion through it, worse saves against the succubus's suggestion and a removable curse (Stupefied 3): Effect: Profane Gift covers only the +1 status bonus; 3 texts (one is a statted passive with no action)" },
  { name: "Eat a Pickle", reason: "the text also gives 'ignores any penalties from emotion effects or fatigue for 1 round' but Effect: Eat a Pickle carries only the 4 temporary HP; and the chef may eat it itself" },
  { name: "Bound in Death", reason: "the strike rider is the tomb or shadow curse, whose second clause (the dead creature's corpse is affected by Peaceful Rest) the linked effect does not carry; the Tomb Jelly's text has no linked effect at all; 3 texts" },
  { name: "Serve Tea", reason: "a drinking action: a living creature heals only when it drinks the tea with an Interact action, and the tea vanishes at the spellskein's next turn; no item or interact model" },
  { name: "Raise Defenses", reason: "the Splinter Officer's text (2 actions, concentrate, divine) gives +1 circumstance AC for 1 round to 'each undead that shares the officer's splintered soul'; no record says which undead share it and modelling it would mean inventing the set (the Clockwork Infantry's Raise Defenses is a reviewed entry)" },
  // #3042: the other never-offered texts of the unmodeled-target batch (spec 2026-12-19-unmodeled-target-batch-1759-design.md), each read against the real 8.7.2 text.
  { name: "Living Shield", reason: "the +2 circumstance AC for an adjacent ally is covered, but 'when the rekhep uses Archon's Protection against an attack against the shielded ally, the rekhep gains the resistance and takes the damage rather than the ally': the module has no such substitution of who takes the damage (Rekhep; Bartolo Posandi's text is the same ability), so the completeness rule leaves the whole text out" },
  { name: "Fox's Wager", reason: "a bargain with a willing creature the warden can see: +1 status to attack rolls and +5 damage against constructs, objects and structures, +2 status to Stealth against humanoids, 'only one wager granted at a time' and 'the wager ends if the target is captured or dies'; the module cannot track being captured, so the effect never ends on the text's own condition (combat end would sweep it), and the bonuses also hang on a toggleable foxs-wager roll option nothing flips" },
  { name: "Gift of Hospitality", reason: "a +2 status bonus to Society and Diplomacy for a willing creature, one gift at a time, which 'ends if the target acts hostile, or if the faydhaan renounces the recipient': the module has no model of acting hostile or of renouncing, so the effect never ends on the text's own condition (combat end would sweep it)" },
  { name: "Pilgrim's Ward", reason: "a once-a-month +1 status bonus to Religion checks and Will saves for a willing creature 'as long as the target creature obeys the edicts and anathemas of the algriever's bonded shrine, or until that algriever grants Pilgrim's Ward to a different creature': the module cannot track obedience to a shrine's edicts, so the effect never ends on the text's own condition (combat end would sweep it)" },
  { name: "Inspire Envoy", reason: "a bargain with a mortal who 'agrees' to a directive (a +1, +2 or +3 status bonus to the dragon's choice of attack rolls, AC or three other statistics) lasting 'until its next daily preparations', which the dragon can Dismiss when the mortal defies the directive: the module cannot track the agreement or the defiance and combat end would sweep the effect, so it never ends on the text's own condition (3 texts, one per dragon age)" },
  { name: "Inspiration", reason: "a token of favour for a single intelligent creature, a +1 status bonus to Crafting, Performance and Will saves 'as long as the creature carries her token and remains in good standing' with the queen, plus muse-dependent extra benefits for a bard: the module has no model of carrying a token or of good standing, so the effect never ends on the text's own condition (combat end would sweep it)" },
  { name: "Bond in Light", reason: "links one living creature (it glows, fast healing 10) and lets the gliminal 'substitute their own AC or corresponding save bonus if it's higher' and divert any amount of the target's damage to itself, until the target is more than 120 feet away, the gliminal falls unconscious or it uses Bond in Light again: the module has no AC or save substitution and no damage diversion, so offering only the opening effect would hand out a benefit that does not end where the text says" },
  { name: "Restore My Masterpiece", reason: "the target is an 'adjacent, willing aberration or creature they modified using fleshwarping' (no actor trait names the modified creatures) and a healer's toolkit must be held; an aberration-only filter would be incomplete" },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const HEAL_RE = /^(?:\d+|\d+d\d+(?:\+\d+)?)$/;
const EFFECT_UUID_RE = /^Compendium\.pf2e\.(?:bestiary|equipment|other)-effects\.Item\.[A-Za-z0-9]{16}$/;
const TARGET_FILTER_RE = /^[a-z][a-z-]*$/;
/** #1673: the targetFilter slug whose one legal target is the creature the actor's bond record names (bond.mjs). */
const BOND_TARGET = "bond-target";
const BOND_REQUIREMENTS = ["bondedWithHost", "bondedOrAdjacentToWard"];
/** #3356: the targetFilter slug whose legal targets are the allies the entry's `allyEvent` requirement names (Obvious Flattery: the striker). */
const EVENT_STRIKER = "event-striker";
/** #1949: the reviewed single-ally filters that take no parameter (evaluated in allyMatchesBuffFilter, combat-leaves-2.mjs). */
const PARAMETERLESS_FILTERS = ["lowerLevelThanSelf", "perceivesUser", "userSeesAndHearsTarget", "notDeafened"]; // #3224: userSeesAndHearsTarget (the user sees and hears the ally)

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "rangeFeet", "targetFilter", "filters", "effectUuid", "choices", "tempHp", "heal", "immunityWindow", "requirements", "audience", "oncePerRound", "replacesPrevious", "includeSelf", "endsWhenNotAdjacent", "whileAdjacent", "onceEachRound", "note", "effectTraits", "reviewer", "fixture"], "entry", p);
  // #2270: the infantry itself is a legal target (Raise Defenses: "the troop or an adjacent creature"); the effect ends when the pair is no longer adjacent.
  if (e.includeSelf !== undefined && e.includeSelf !== true) p.push("includeSelf must be true when present (omit it otherwise)");
  if (e.endsWhenNotAdjacent !== undefined && e.endsWhenNotAdjacent !== true) p.push("endsWhenNotAdjacent must be true when present (omit it otherwise)");
  // #3224: the bonus applies only WHILE the user is adjacent and can act (the effect stays for its duration), so it can never also end for good when the pair separates.
  if (e.whileAdjacent !== undefined && e.whileAdjacent !== true) p.push("whileAdjacent must be true when present (omit it otherwise)");
  if (e.whileAdjacent === true && e.endsWhenNotAdjacent !== undefined) p.push("whileAdjacent and endsWhenNotAdjacent are mutually exclusive (one keeps the effect and toggles the bonus, the other removes the effect)");
  // #2726: "all" adds the standing opponents to the target pool (Spotlight: "a target other than itself": any creature); only a text that allows any creature may carry it.
  if (e.audience !== undefined && !(e.audience === "all" && e.targetFilter === "creature")) p.push('audience must be "all" and only with targetFilter "creature" when present (omit it for allies only)');
  if (e.onceEachRound !== undefined && e.onceEachRound !== true) p.push("onceEachRound must be true when present (omit it otherwise)");
  if (e.note !== undefined && !isStr(e.note)) p.push("note must be a non-empty string when present (appended to the usage card text)");
  if (!/^ally-single\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be ally-single|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be an integer 0-3 (0 is a free action)");
  // #1673: a bond-target entry (Interpose) has one legal target, the creature its bond record names, so it has no range.
  if (e.targetFilter === BOND_TARGET || e.targetFilter === EVENT_STRIKER) {
    if (e.rangeFeet !== null) p.push(`a ${e.targetFilter} entry has no range: rangeFeet must be null`);
  } else if (!(posInt(e.rangeFeet) || e.rangeFeet === "reach")) p.push('rangeFeet must be a positive integer or "reach" (the creature\'s own melee reach; null only with targetFilter "bond-target")');
  if (!(isStr(e.targetFilter) && (e.targetFilter === "creature" || TARGET_FILTER_RE.test(e.targetFilter)))) p.push('targetFilter must be "creature" or a trait slug (undead, kobold, minion)');
  if (e.filters !== undefined) {
    if (!Array.isArray(e.filters)) p.push("filters must be a list");
    else e.filters.forEach((f, i) => {
      // #1949: `lowerLevelThanSelf` (the ally's level is strictly lower than the user's) and `perceivesUser` (the ally detects the user with any sense) carry no parameters.
      if (isObj(f) && PARAMETERLESS_FILTERS.includes(f.type)) noExtra(f, ["type"], `filters[${i}] (${f.type})`, p);
      else if (!isObj(f) || f.type !== "hears" || typeof f.understand !== "boolean") p.push(`filters[${i}]: only { type: "hears", understand: boolean }, { type: "lowerLevelThanSelf" }, { type: "perceivesUser" } or { type: "userSeesAndHearsTarget" } is a reviewed filter`);
      else noExtra(f, ["type", "understand"], `filters[${i}]`, p);
    });
  }
  if (e.effectUuid !== undefined && !EFFECT_UUID_RE.test(String(e.effectUuid))) p.push("effectUuid must be a Compendium.pf2e.bestiary-effects (or equipment/other-effects) item link by id");
  if (e.effectUuid === undefined && e.heal === undefined) p.push("an entry needs an effectUuid or a heal (tempHp rides on an effect)");
  if (e.choices !== undefined) {
    if (e.effectUuid === undefined) p.push("choices need an effectUuid");
    if (!Array.isArray(e.choices) || e.choices.length < 2) p.push("choices must list at least two options");
    else {
      const keys = new Set();
      e.choices.forEach((c, i) => {
        if (!isObj(c)) return p.push(`choices[${i}]: must be an object`);
        noExtra(c, ["key", "label", "flag", "index"], `choices[${i}]`, p);
        if (!/^[a-z][a-z0-9-]*$/.test(String(c.key))) p.push(`choices[${i}]: key must be a slug`);
        if (!isStr(c.label)) p.push(`choices[${i}]: label required`);
        if (!isStr(c.flag)) p.push(`choices[${i}]: flag (the effect's ChoiceSet flag) required`);
        if (!(Number.isInteger(c.index) && c.index >= 0)) p.push(`choices[${i}]: index (into the ChoiceSet's own choices) must be a non-negative integer`);
        if (keys.has(c.key)) p.push(`choices[${i}]: duplicate key`);
        keys.add(c.key);
      });
    }
  }
  // #3122: the item's own emotion / mental traits, so a creature immune to them is not a target (effect-trait-immunity.mjs). Reviewed per entry; #3130 adds the other rows.
  if (e.effectTraits !== undefined && !(Array.isArray(e.effectTraits) && e.effectTraits.length > 0 && new Set(e.effectTraits).size === e.effectTraits.length && e.effectTraits.every((t) => EFFECT_IMMUNITY_TRAITS.includes(t)))) {
    p.push("effectTraits must be a non-empty list of distinct emotion / mental traits");
  }
  if (e.tempHp !== undefined) {
    if (!isObj(e.tempHp)) p.push("tempHp must be an object");
    else {
      noExtra(e.tempHp, ["amount"], "tempHp", p);
      if (!posInt(e.tempHp.amount)) p.push("tempHp: amount must be a positive integer");
    }
    if (e.effectUuid === undefined) p.push("tempHp needs the linked effect that tracks and expires it");
  }
  if (e.heal !== undefined) {
    if (!isObj(e.heal)) p.push("heal must be an object");
    else {
      noExtra(e.heal, ["formula", "includeSelf", "ignoreImmunity"], "heal", p);
      if (!HEAL_RE.test(String(e.heal.formula))) p.push("heal: formula must be a number or dice formula");
      if (e.heal.includeSelf !== false) p.push("heal: includeSelf must be false (one chosen ally)");
      if (e.heal.ignoreImmunity !== true) p.push("heal: ignoreImmunity must be true (the only reviewed shape)");
    }
  }
  if (e.immunityWindow !== undefined) {
    const w = e.immunityWindow;
    if (!isObj(w)) p.push("immunityWindow must be an object");
    else {
      noExtra(w, ["seconds", "appliesTo"], "immunityWindow", p);
      if (!posInt(w.seconds)) p.push("immunityWindow: seconds must be a positive integer");
      if (w.appliesTo !== "benefited") p.push('immunityWindow: appliesTo must be "benefited"');
    }
  }
  // #2271: the Theater Phantasm's Spotlight. `oncePerRound`: the text's once-per-round frequency is the module's one-round recharge (PF2e never
  // restores a per-round counter); `replacesPrevious`: using it again ends the designator's earlier effect (the executor deletes it first).
  if (e.oncePerRound !== undefined && e.oncePerRound !== true) p.push("oncePerRound must be true when present");
  if (e.replacesPrevious !== undefined && e.replacesPrevious !== true) p.push("replacesPrevious must be true when present");
  if (e.replacesPrevious === true && e.effectUuid === undefined) p.push("replacesPrevious needs a linked effect (the one it deletes)");
  if (e.requirements !== undefined) {
    if (!Array.isArray(e.requirements)) p.push("requirements must be a list");
    else e.requirements.forEach((r, i) => {
      // #1673: the two bond predicates (bond.mjs) are reviewed requirements too.
      if (isObj(r) && BOND_REQUIREMENTS.includes(r.type)) return noExtra(r, ["type"], `requirements[${i}]`, p);
      // #3356: the allyEvent predicate (creature-events.mjs validates its shape).
      if (isObj(r) && r.type === "allyEvent") return p.push(...predicateProblems(r).map((m) => `requirements[${i}]: ${m}`));
      if (!isObj(r) || r.type !== "lastActionWas" || r.kind !== "cast") p.push(`requirements[${i}]: only { type: "lastActionWas", kind: "cast" } or a bond predicate is a reviewed requirement`);
      else noExtra(r, ["type", "kind"], `requirements[${i}]`, p);
    });
  }
  if (e.targetFilter === EVENT_STRIKER && !(Array.isArray(e.requirements) && e.requirements.some((r) => isObj(r) && r.type === "allyEvent" && r.subject === "striker"))) p.push("an event-striker entry needs an allyEvent requirement with subject striker");
  if (e.targetFilter === BOND_TARGET && !(Array.isArray(e.requirements) && e.requirements.some((r) => isObj(r) && BOND_REQUIREMENTS.includes(r.type)))) p.push("a bond-target entry needs a bond requirement");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the
 * rest still load. Mirrors data/schema/npc-ally-single-effects.schema.json. */
export function validateAllySingleTable(raw) {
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
export async function loadAllySingleTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-ally-single-effects.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateAllySingleTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1759: skipping ally-single table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1759: ally-single table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadAllySingleTable` has resolved. */
export function getAllySingleTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setAllySingleTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function allySingleEntryFor(item, table = getAllySingleTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  const found = table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
  if (!found) warnHashMiss("ally-single table", item, hash, table); // #4163: a name that matches a row but not its hash is loud
  return found;
}

/** A frequency whose remaining `value` is absent (the pack texts of a vizier dragon's per-round words) counts
 * as unspent: PF2e's own refresh maintains `value` on a live item. */
function normalFrequency(frequency) {
  if (!frequency) return null;
  return typeof frequency.value === "number" || typeof frequency.max !== "number" ? frequency : { ...frequency, value: frequency.max };
}

/** The `parseSelfAbility` descriptor for a table entry: the shape the regex parser builds for an `allyEffectSingle`
 * ability (npc-self-parse.mjs recognizeAllyEffect) plus the optional `filters`, `choices`, `tempHp`, `heal` and
 * `immunityWindow` under `params` and the entry's `requirements`. `allySingleEntryKey` marks a reviewed entry:
 * its linked effect was checked against the text, so the vocabulary builder's generic self-effect safety screen
 * does not apply to it. */
export function descriptorFromSingleEntry(entry, item = null) {
  const params = { rangeFeet: entry.rangeFeet, targetFilter: entry.targetFilter };
  if (entry.effectUuid) params.effectUuid = entry.effectUuid;
  if (entry.filters?.length) params.filters = entry.filters.map((f) => ({ ...f }));
  if (entry.choices) params.choices = entry.choices.map((c) => ({ ...c }));
  if (entry.tempHp) params.tempHp = { ...entry.tempHp };
  if (entry.heal) params.heal = { ...entry.heal };
  if (entry.immunityWindow) params.immunityWindow = { ...entry.immunityWindow };
  if (entry.effectTraits) params.effectTraits = [...entry.effectTraits]; // #3122
  if (entry.audience) params.audience = entry.audience; // #2726
  if (entry.includeSelf) params.includeSelf = true; // #2270
  if (entry.endsWhenNotAdjacent) params.endsWhenNotAdjacent = true; // #2270
  if (entry.whileAdjacent) params.whileAdjacent = true; // #3224
  if (entry.note) params.note = entry.note; // #2270
  // #2725: "once per round" is read from the item's own frequency, so no entry can be forgotten. PF2e never restores a per-round counter, so such an
  // item takes the module's one-round recharge ("1": back next round, and not usable twice in a round) instead of the counter. `onceEachRound`
  // (#2270, which also needs the item's per-round frequency) and `oncePerRound` (#2271, which needs no item) stay valid for existing rows.
  const frequency = item?.system?.frequency;
  const perRound = (frequency?.per === "round" && frequency.max === 1) || entry.oncePerRound === true;
  if (entry.replacesPrevious) params.replacesPrevious = true; // #2271
  return {
    family: "allyEffectSingle",
    cost: entry.cost,
    // #2271/#2725: a once-per-round entry takes the module's one-round recharge instead of the counter (never restored for a per-round frequency)
    frequency: perRound ? null : normalFrequency(frequency),
    requirements: (entry.requirements ?? []).map((r) => ({ ...r })),
    rechargeFormula: perRound ? "1" : null,
    crossRecharge: null,
    glowRider: false,
    corpse: null,
    conditions: [],
    params,
    allySingleEntryKey: entry.key,
  };
}

const windowLabel = (seconds) => (seconds >= 86400 ? `${Math.round(seconds / 86400)} day` : seconds >= 3600 ? `${Math.round(seconds / 3600)} hour` : `${Math.round(seconds / 60)} min`);

/** The vocabulary wording of a single-ally entry for one ally (and one choice, for a Command): who it affects, what
 * it does (the heal, the temporary HP, the effect's own summary and duration) and its window. */
export function describeAllySingle(params, { allyName = null, effectSummary = null, durationLabel = null, choice = null } = {}) {
  const who = allyName ?? "a willing ally";
  const lasts = durationLabel ? `; lasts ${durationLabel}` : "";
  const window = params.immunityWindow ? `; ${who} cannot benefit again for ${windowLabel(params.immunityWindow.seconds)}` : "";
  const what = effectSummary ?? "effect";
  if (choice) return `orders ${who}: ${choice.label}${lasts}`;
  if (params.heal && !params.effectUuid) return `heals ${who} for ${params.heal.formula} HP${window}`;
  if (params.heal) return `heals ${who} for ${params.heal.formula} HP and buffs them: ${what}${lasts}${window}`;
  if (params.tempHp) return `gives ${who} ${params.tempHp.amount} temporary HP${lasts}${window}`;
  return `buffs ${who}: ${what}${lasts}${window}`;
}
