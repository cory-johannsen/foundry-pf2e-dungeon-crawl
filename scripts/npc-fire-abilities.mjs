/**
 * #1591: NPC fire abilities. The ravener's Manipulate Flames ("Every foe within 60 feet taking persistent fire
 * damage takes 5d6 fire damage") and the Totum Font's Brilliance of Flame ("flies 30 feet and explodes in a
 * fiery Elemental Eruption", requiring the font to be attuned to fire). The compendium text is prose, so a
 * reviewed table (data/npc-fire-abilities.json) pins each variant to its text by `descriptionHash`; a changed
 * text disables only that entry. This pure module holds the table loader and validator, the matcher and the
 * rules helpers (which foes are hit, whether the attunement holds, the damage type an item's own
 * `DamageAlteration` rules override to). dungeon-combat.mjs wires them to the executors.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { actorHasPersistentDamage } from "./npc-ability-parse.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const FAMILIES = Object.freeze(["foeAreaDamage", "moveThenUse", "reactionGate", "moveThenStrike", "multiStrike", "eruptionPush", "afterStrikeUse", "areaSaveCondition", "attunementSwitch"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v) => typeof v === "string" && v.length > 0;
const nonEmptyList = (v) => Array.isArray(v) && v.length > 0 && v.every(nonEmpty);
/** #1980: a roll-option gate is one option or a non-empty list of them ("any of"). */
const validGate = (v) => nonEmpty(v) || nonEmptyList(v);

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (!FAMILIES.includes(e.family)) p.push(`family must be one of ${FAMILIES.join("/")}`);
  if (!nonEmpty(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.family === "foeAreaDamage") {
    if (!(Number.isFinite(e.rangeFeet) && e.rangeFeet > 0)) p.push("rangeFeet must be a positive number");
    if (!nonEmpty(e.persistentType)) p.push("persistentType required");
    if (!nonEmpty(e.damage)) p.push("damage required");
    if (!nonEmpty(e.damageType)) p.push("damageType required");
  } else if (e.family === "moveThenUse") {
    if (!validGate(e.requiresRollOption)) p.push("requiresRollOption must be a non-empty string or a non-empty list of non-empty strings");
    if (!(isObj(e.move) && e.move.mode === "fly" && Number.isInteger(e.move.feet) && e.move.feet > 0)) p.push("move must be { mode: \"fly\", feet: a positive integer }");
    if (!(isObj(e.then) && nonEmpty(e.then.itemSlug) && Number.isInteger(e.then.cost) && e.then.cost >= 0)) p.push("then must be { itemSlug, cost: an integer of at least 0 }");
  } else if (e.family === "moveThenStrike") {
    if (!validGate(e.requiresRollOption)) p.push("requiresRollOption must be a non-empty string or a non-empty list of non-empty strings");
    if (!(isObj(e.move) && e.move.mode === "fly" && Number.isInteger(e.move.feet) && e.move.feet > 0)) p.push("move must be { mode: \"fly\", feet: a positive integer }");
    if (!(isObj(e.strike) && nonEmpty(e.strike.limb) && e.strike.notAttackedThisTurn === true)) p.push("strike must be { limb, notAttackedThisTurn: true }");
  } else if (e.family === "multiStrike") {
    if (!validGate(e.requiresRollOption)) p.push("requiresRollOption must be a non-empty string or a non-empty list of non-empty strings");
    if (!(Number.isInteger(e.strikes) && e.strikes >= 2)) p.push("strikes must be an integer of at least 2");
    if (!nonEmpty(e.limb)) p.push("limb required");
    if (e.distinctTargets !== true) p.push("distinctTargets must be true");
    if (!nonEmpty(e.rollOption)) p.push("rollOption required");
  } else if (e.family === "eruptionPush") {
    if (!validGate(e.requiresRollOption)) p.push("requiresRollOption must be a non-empty string or a non-empty list of non-empty strings");
    if (!(isObj(e.then) && nonEmpty(e.then.itemSlug))) p.push("then must be { itemSlug }");
    if (!(isObj(e.push) && Number.isInteger(e.push.feet) && e.push.feet > 0 && Number.isInteger(e.push.successFeet) && e.push.successFeet > 0 && e.push.successFeet <= e.push.feet)) p.push("push must be { feet, successFeet }: positive integers, successFeet at most feet");
  } else if (e.family === "afterStrikeUse") {
    if (!validGate(e.requiresRollOption)) p.push("requiresRollOption must be a non-empty string or a non-empty list of non-empty strings");
    if (!(isObj(e.afterStrike) && nonEmpty(e.afterStrike.limb) && e.afterStrike.outcome === "hit")) p.push("afterStrike must be { limb, outcome: \"hit\" }");
    if (e.use !== "grapple") p.push("use must be \"grapple\"");
  } else if (e.family === "areaSaveCondition") {
    if (!validGate(e.requiresRollOption)) p.push("requiresRollOption must be a non-empty string or a non-empty list of non-empty strings");
    if (!(Number.isInteger(e.radiusFeet) && e.radiusFeet > 0)) p.push("radiusFeet must be a positive integer");
    if (!["fortitude", "reflex", "will"].includes(e.save)) p.push("save must be fortitude, reflex or will");
    if (!(Number.isInteger(e.dc) && e.dc > 0)) p.push("dc must be a positive integer");
    const cond = (c, withValue) => isObj(c) && nonEmpty(c.condition) && Number.isInteger(c.durationSeconds) && c.durationSeconds > 0 && (!withValue || (Number.isInteger(c.value) && c.value > 0));
    if (!cond(e.onFail, true)) p.push("onFail must be { condition, value, durationSeconds }: a condition, a positive value and a positive duration");
    if (!(cond(e.escalation, false) && nonEmpty(e.escalation.whenCarrying) && nonEmpty(e.escalation.source))) p.push("escalation must be { whenCarrying, source, condition, durationSeconds }");
  } else if (e.family === "attunementSwitch") {
    if (e.option !== "elemental-attunement") p.push("option must be \"elemental-attunement\"");
    if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be an integer from 1 to 3");
  } else if (e.family === "reactionGate") {
    if (!nonEmptyList(e.requiresAnyRollOption)) p.push("requiresAnyRollOption must be a non-empty list of non-empty strings");
  }
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem;
 * the rest still load. Mirrors the JSON schema (data/schema/npc-fire-abilities.schema.json). */
export function validateFireTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const key = `${e.name}|${e.descriptionHash}`;
    if (seen.has(key)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(key);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no fire ability is
 * offered); failures are not cached. */
export async function loadFireTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-fire-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateFireTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1591: skipping fire-table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1591: fire table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadFireTable` has resolved. */
export function getFireTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setFireTable(entries) {
  TABLE_CACHE = entries;
}

/** The table entry for `item` (matching name and description hash), or null. */
export function fireEntryFor(item, table) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** The foes (`{ actor, ... }`) within `rangeFeet` (by `distanceFeetOf(foe)`) that are taking persistent
 * `persistentType` damage. An unreadable distance never qualifies. */
export function foesInFireRange({ foes = [], distanceFeetOf, rangeFeet, persistentType } = {}) {
  return Array.from(foes).filter((foe) => {
    const distance = Number(distanceFeetOf?.(foe));
    return Number.isFinite(distance) && distance <= rangeFeet && actorHasPersistentDamage(foe?.actor, persistentType);
  });
}

/** Whether `rollOptions` (an array of the actor's roll options; null when unreadable) holds `option`, or, when
 * `option` is a list (#1980: "attuned to air, fire or water"), any of its options. An empty or missing gate is never met. */
export function attunementMet(rollOptions, option) {
  if (!Array.isArray(rollOptions)) return false;
  if (Array.isArray(option)) return option.some((o) => typeof o === "string" && rollOptions.includes(o));
  return typeof option === "string" && rollOptions.includes(option);
}

/** #1980: the any-of attunement list gating the reaction `item` (the Totum Font's Reactive Strike or Shield Block,
 * matched by name and description hash), or null when `item` has no `reactionGate` entry. */
export function reactionGateFor(item, table) {
  const entry = fireEntryFor(item, table);
  return entry?.family === "reactionGate" ? entry.requiresAnyRollOption : null;
}

/** The `value` of the first `DamageAlteration` rule of `item` that overrides the damage type and whose whole
 * predicate holds in `rollOptions` (the font's "attuned to fire: fire damage"); null when none or when the
 * options are unreadable. */
export function damageTypeOverride(item, rollOptions) {
  if (!Array.isArray(rollOptions)) return null;
  for (const rule of item?.system?.rules ?? []) {
    if (rule?.key !== "DamageAlteration" || rule.mode !== "override" || rule.property !== "damage-type") continue;
    const predicate = Array.isArray(rule.predicate) ? rule.predicate : [];
    if (predicate.every((p) => typeof p === "string" && rollOptions.includes(p))) return rule.value ?? null;
  }
  return null;
}

/** The damage type a breath-weapon item deals: its own override for the actor's current roll options
 * (`getRollOptions`), else the type parsed from its text. Never throws. */
export function breathDamageType(item, actor, parsedType) {
  let options = null;
  try {
    options = actor?.getRollOptions?.() ?? null;
  } catch {
    options = null;
  }
  return damageTypeOverride(item, Array.isArray(options) ? options : null) ?? parsedType;
}

const ATTUNEMENT_PREFIX = "elemental-attunement:";

/** The attunement RollOption rule of `item` as `{ index, rule }`, or null (a toggleable `elemental-attunement` rule
 * with a suboption list; `item.system.rules` is the source Array of plain objects, live and in the compendium). */
function attunementRuleOf(item) {
  const rules = item?.system?.rules;
  if (!Array.isArray(rules)) return null;
  const index = rules.findIndex((r) => r?.key === "RollOption" && r.option === "elemental-attunement" && Array.isArray(r.suboptions));
  return index >= 0 ? { index, rule: rules[index] } : null;
}

/** #1980: the elements the font can attune to: the values of the attunement rule's suboptions (objects with a
 * `value`, as in the compendium and live, or plain strings), or [] when the item has no such rule. */
export function attunementElements(item) {
  const found = attunementRuleOf(item);
  if (!found) return [];
  return found.rule.suboptions.map((s) => (typeof s === "string" ? s : s?.value)).filter(nonEmpty);
}

/** #1980: the element `rollOptions` (an Array, or null when unreadable) say the font is attuned to, among `elements`. */
export function currentAttunement(rollOptions, elements) {
  if (!Array.isArray(rollOptions)) return null;
  return elements.find((e) => rollOptions.includes(`${ATTUNEMENT_PREFIX}${e}`)) ?? null;
}

/** #1980: the element to attune to: the one whose abilities reach the most creatures (`targetsByElement`: element to
 * count); a tie, or no target anywhere, keeps `current`; with no current element the first of `elements`. */
export function chooseAttunement({ elements = [], current = null, targetsByElement = {} } = {}) {
  if (!elements.length) return null;
  const count = (e) => Number(targetsByElement[e]) || 0;
  let best = current && elements.includes(current) ? current : elements[0];
  for (const e of elements) if (count(e) > count(best)) best = e;
  return best;
}

/** #1980: the reviewed Elemental Attunement item of `actor` (matched by name and description hash through `table`)
 * as `{ item, elements }`, or null. */
export function findAttunement(actor, table) {
  for (const item of Array.from(actor?.items ?? [])) {
    if (fireEntryFor(item, table)?.family !== "attunementSwitch") continue;
    const elements = attunementElements(item);
    if (elements.length) return { item, elements };
  }
  return null;
}

/**
 * #1980: attunes `actor` to `element`: writes `selection` into a copy of the attunement rule (the system's own
 * RollOption toggle stores the choice there) through `item.update`, then re-reads `actor.getRollOptions()`. Returns
 * `{ switched: true }` only when the roll option now names `element`; otherwise `{ switched: false, note }` (an
 * unreadable list, a write the system did not apply, a refused update). Never throws.
 */
export async function switchAttunement(actor, element, table) {
  try {
    const found = findAttunement(actor, table);
    if (!found) return { switched: false, note: "Elemental Attunement: no reviewed attunement item found" };
    if (!found.elements.includes(element)) return { switched: false, note: `Elemental Attunement: ${element} is not one of ${found.elements.join(", ")}` };
    const { index } = attunementRuleOf(found.item);
    const rules = JSON.parse(JSON.stringify(found.item.system.rules));
    rules[index].selection = element;
    await found.item.update({ "system.rules": rules });
    const options = actor.getRollOptions?.();
    if (!Array.isArray(options)) return { switched: false, note: `Elemental Attunement: could not confirm the switch to ${element} (roll options unreadable)` };
    if (!options.includes(`${ATTUNEMENT_PREFIX}${element}`)) return { switched: false, note: `Elemental Attunement: the switch to ${element} did not take effect -- set it by hand` };
    return { switched: true };
  } catch (err) {
    return { switched: false, note: `Elemental Attunement: switching to ${element} failed (${err?.message ?? err}) -- set it by hand` };
  }
}

/**
 * #1980: the radius, save and DC Briar's Hold's text states: `{ radiusFeet, save, dc }` from "within N feet" and its
 * `@Check[save|dc:N]` enricher, or null when either is missing (a changed text is never guessed at).
 */
export function readAreaSave(item) {
  const text = item?.system?.description?.value;
  if (typeof text !== "string") return null;
  const radius = /within (\d+) feet/.exec(text);
  const check = /@Check\[(fortitude|reflex|will)\|dc:(\d+)\]/.exec(text);
  if (!radius || !check) return null;
  return { radiusFeet: Number(radius[1]), save: check[1], dc: Number(check[2]) };
}

/**
 * What the Totum Font's Elemental Eruption text says it does: `{ distanceFeet, formula, damageType, save, dc }`
 * from its `@Template[type:emanation|distance:N]`, `@Damage[NdM[type]...]` and `@Check[save|dc:N|basic]`
 * enrichers, or null when any is missing (a changed text is never guessed at). The shared breath-weapon parser
 * does not read this item (its `@Template` carries a `type:` prefix), so this is the Eruption's own reader.
 */
export function readEruption(item) {
  const text = item?.system?.description?.value;
  if (typeof text !== "string") return null;
  const area = /@Template\[type:emanation\|distance:(\d+)\]/.exec(text);
  const damage = /@Damage\[(\d+d\d+)\[(\w+)\]/.exec(text);
  const check = /@Check\[(\w+)\|dc:(\d+)\|basic\]/.exec(text);
  if (!area || !damage || !check) return null;
  return { distanceFeet: Number(area[1]), formula: damage[1], damageType: damage[2], save: check[1], dc: Number(check[2]) };
}
