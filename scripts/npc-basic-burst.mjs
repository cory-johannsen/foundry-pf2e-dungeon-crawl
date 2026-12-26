/**
 * #3481: reviewed basic-save bursts. A troop (or a swarm or a unit) with an ability like Sacred Salvo ("a burst, distance 10 within 50 feet that deals
 * 3d6 bludgeoning plus 1d6 vitality damage to undead, with a Reflex DC 22 basic save; when the troop is reduced to 2 or fewer segments, this area
 * decreases to a burst, distance 5", pf2e 8.7.2, Orc Skullcrushers) has no family: the generic parse reads no burst-with-range basic save. Each ability
 * is a reviewed row of data/npc-basic-burst-saves.json pinned to its item text by `descriptionHash`; a changed text disables the row. Rows are written
 * only for texts the audit tool (tools/audit-basic-burst-saves.mjs) marks fully covered: a condition on a failure, a rider, or a second damage line
 * that no trait limits is never half-modeled.
 *
 * A row: `{ name, descriptionHash, rangeFeet, burst: [{ feet, whenSegmentsAtMost? }], save: { type, dc }, damage: [{ formula, type, onlyTraits? }] }`.
 * #3647: five optional rider fields: `recharge: { dice }`, `gmNote`, a precision damage line (`precision`, `when`), `rangeBonus: { feet, when }` and `after.move`.
 * #3649: `riders: { fail, criticalFailure }` (scripts/burst-riders.mjs): a condition, penalty or persistent damage after the damage, from the creature's own degree.
 * #3726: `iwr: { weakerOf: ["piercing", "bludgeoning"] }` (Pistol Salvo): the burst's base damage uses the weaker of each creature's resistance or immunity to those types.
 * #3718: `zone: { difficult: true, durationSeconds }` makes a burst-shaped timed difficult-terrain Region at the burst centre before the saves (Take Root).
 * The cost is the item's own `system.actions.value` and the area-damage roll option comes from the item's own text (areaDamageOptionsFor, #3385), so
 * neither is stored. This file is the pure part: the validator, loader and matcher, `burstFeetFor` and `damageLinesFor`; the offer and the execution
 * are npc-basic-burst-execute.mjs. #2388: neither file imports the combat core.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { riderProblems, hasHold } from "./burst-riders.mjs"; // #3649, #3718
import { rowFrequencyProblem } from "./burst-frequency.mjs"; // #3653

const MODULE_ID = "pf2e-dungeon-crawl";
export const BASIC_BURST_FAMILY = "basicBurst";
const SAVES = ["fortitude", "reflex", "will"];
const DAMAGE_RE = /^\d+d\d+(?:\+\d+)?$/;
const FLAT_RE = /^[1-9]\d*$/; // #3652: a flat whole-number amount ("1 bleed")
/** #3652: the damage types a line, a type choice or a splash may name (pf2e's). */
export const DAMAGE_TYPES = Object.freeze(["acid", "bleed", "bludgeoning", "cold", "electricity", "fire", "force", "mental", "piercing", "poison", "slashing", "sonic", "spirit", "vitality", "void"]);
/** #3648: a troop segment is 4 squares (Troop Defenses glossary), so "reduced to 8 or fewer squares" is `whenSegmentsAtMost: 2`. */
export const SQUARES_PER_SEGMENT = 4;
const RECHARGE_RE = /^\d+d\d+$/;
/** #3647: the closed lists of the rider fields. */
export const GM_NOTES = Object.freeze(["extinguishFire", "tremorTerrain", "plantsItself", "criticalFailureExtraDamage"]); // #3726: Pistol Salvo's extra damage on a critical failure, applied by hand
const PRECISION_WHEN = "userHiddenFromTarget";
export const MODE_SHAPES = Object.freeze(["burst", "cone"]); // #3650
const SAVE_MODIFIER_WHEN = "targetInBrightLight"; // #3650

/** #3718: the terrain a row's `zone` makes: plain difficult terrain, the precedent of Solidify Mist and the toppling shelf (every movement mode, no per-mode level). */
export const ZONE_TERRAIN = Object.freeze({ kind: "rubble", appliesToModes: Object.freeze(["land", "fly", "swim", "burrow", "climb"]) });

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

/** The problems with a size list (`burst` or a mode's `size`): feet, optional segment/squares threshold, exactly one unconditional entry. */
function sizeProblems(list, where) {
  const p = [];
  if (!Array.isArray(list) || !list.length) return [`${where} must be a non-empty list`];
  let unconditional = 0;
  const seen = new Set();
  list.forEach((b, i) => {
    if (!isObj(b)) return p.push(`${where}[${i}] must be an object`);
    noExtra(b, ["feet", "whenSegmentsAtMost", "whenSquaresAtMost"], `${where}[${i}]`, p);
    if (!posInt(b.feet)) p.push(`${where}[${i}].feet must be a positive integer`);
    if (b.whenSegmentsAtMost !== undefined && b.whenSquaresAtMost !== undefined) return p.push(`${where}[${i}]: whenSegmentsAtMost and whenSquaresAtMost are the same threshold: give one`);
    let at = b.whenSegmentsAtMost; // #3648: a squares threshold is read as segments (4 squares each)
    if (b.whenSquaresAtMost !== undefined) {
      if (!posInt(b.whenSquaresAtMost) || b.whenSquaresAtMost % SQUARES_PER_SEGMENT !== 0) return p.push(`${where}[${i}].whenSquaresAtMost must be a positive multiple of ${SQUARES_PER_SEGMENT} (a segment is ${SQUARES_PER_SEGMENT} squares)`);
      at = b.whenSquaresAtMost / SQUARES_PER_SEGMENT;
    }
    if (at === undefined) unconditional += 1;
    else if (!posInt(at)) p.push(`${where}[${i}].whenSegmentsAtMost must be a positive integer`);
    else if (seen.has(at)) p.push(`${where}[${i}]: duplicate whenSegmentsAtMost`);
    else seen.add(at);
  });
  if (unconditional !== 1) p.push(`${where} must have exactly one unconditional entry (no whenSegmentsAtMost): the size at full strength and at an unreadable segment count`);
  return p;
}

/** The problems with a damage line list. */
function damageProblems(list, where) {
  const p = [];
  if (!Array.isArray(list) || !list.length) return [`${where} must be a non-empty list`];
  list.forEach((d, i) => {
    if (!isObj(d)) return p.push(`${where}[${i}] must be an object`);
    noExtra(d, ["formula", "type", "onlyTraits", "precision", "when", "typeChoices", "choiceFlag", "persistent"], `${where}[${i}]`, p);
    if (!DAMAGE_RE.test(String(d.formula)) && !FLAT_RE.test(String(d.formula))) p.push(`${where}[${i}].formula must be dice like 3d6 or 2d12+7, or a whole number like 1`);
    if (d.typeChoices !== undefined || d.choiceFlag !== undefined) {
      // #3652: the type is chosen at use (Bombing Barrage): a list of types and the item's selection key, never a fixed type
      if (d.type !== undefined) p.push(`${where}[${i}]: typeChoices replaces type: give one`);
      if (!Array.isArray(d.typeChoices) || d.typeChoices.length < 2) p.push(`${where}[${i}].typeChoices must be a list of two or more damage types`);
      else for (const t of d.typeChoices) if (!DAMAGE_TYPES.includes(t)) p.push(`${where}[${i}].typeChoices: unknown damage type ${JSON.stringify(t)}`);
      if (!isStr(d.choiceFlag)) p.push(`${where}[${i}].choiceFlag required with typeChoices (the item's rulesSelections key)`);
      if (d.typeChoices === undefined) p.push(`${where}[${i}].choiceFlag needs typeChoices`);
      if (d.precision !== undefined) p.push(`${where}[${i}]: a type-choice line may not be a precision line`);
    } else if (!isStr(d.type)) p.push(`${where}[${i}].type required`);
    if (d.persistent !== undefined) {
      // #3652: a persistent part is applied as the persistent-damage condition per creature, never part of the immediate roll
      if (d.persistent !== true) p.push(`${where}[${i}].persistent must be true`);
      if (i === 0) p.push(`${where}[0] may not be a persistent line (the first line is the immediate damage)`);
      if (d.typeChoices !== undefined || d.precision !== undefined) p.push(`${where}[${i}]: a persistent line is neither a type choice nor a precision line`);
    }
    if (d.precision !== undefined && d.precision !== true) p.push(`${where}[${i}].precision must be true`);
    if (d.when !== undefined && d.precision !== true) p.push(`${where}[${i}].when needs precision: true`);
    if (d.precision === true) {
      // #3647: a precision line is the attack's own type, never the first line, never trait-limited, and applies only when the user is hidden from the target
      if (i === 0) p.push(`${where}[0] may not be a precision line (the first line hits every target)`);
      if (d.when !== PRECISION_WHEN) p.push(`${where}[${i}].when must be "${PRECISION_WHEN}"`);
      if (d.onlyTraits !== undefined) p.push(`${where}[${i}] is a precision line and may not also be trait-limited`);
      if (i > 0 && list[0]?.type !== d.type) p.push(`${where}[${i}].type must be the first line's type (a precision line deals the attack's own type)`);
    } else if (d.onlyTraits !== undefined) {
      if (!Array.isArray(d.onlyTraits) || !d.onlyTraits.length || !d.onlyTraits.every(isStr)) p.push(`${where}[${i}].onlyTraits must be a non-empty list of trait slugs`);
      if (i === 0) p.push(`${where}[0] may not be trait-limited (the first line hits every target)`);
    } // #3651: a later line may hit every target too (the lines are one damage application)
  });
  return p;
}

/** #3729: a mode's optional `when`: `{ cloak: boolean }` (offered only while the actor's Cloak of High Tide is, or is not, active), and nothing else. */
function modeWhenProblems(when, where) {
  if (when === undefined) return [];
  if (!isObj(when)) return [`${where} must be an object`];
  const p = [];
  noExtra(when, ["cloak"], where, p);
  if (typeof when.cloak !== "boolean") p.push(`${where}.cloak must be a boolean`);
  return p;
}

/**
 * #3650: the shape of the row's area and damage: one implicit mode (`rangeFeet`, `burst`, and `damage` or `damageByActions`), or `modes` (two to four
 * alternative areas, each `{ shape: "burst" | "cone", rangeFeet?, size, damage }`), never both forms.
 */
function shapeProblems(e) {
  const p = [];
  const flat = ["rangeFeet", "burst", "damage"].filter((k) => e[k] !== undefined);
  if (e.modes !== undefined) {
    if (flat.length || e.damageByActions !== undefined) return [`modes replaces ${[...flat, ...(e.damageByActions !== undefined ? ["damageByActions"] : [])].join(", ")}: give one form`];
    if (!Array.isArray(e.modes) || e.modes.length < 2 || e.modes.length > 4) return ["modes must be two to four alternative areas (a single area is a plain row)"];
    e.modes.forEach((m, i) => {
      const w = `modes[${i}]`;
      if (!isObj(m)) return p.push(`${w} must be an object`);
      noExtra(m, ["shape", "rangeFeet", "size", "damage", "when"], w, p);
      p.push(...modeWhenProblems(m.when, `${w}.when`)); // #3729
      if (!MODE_SHAPES.includes(m.shape)) p.push(`${w}.shape must be one of ${MODE_SHAPES.join("/")}`);
      if (m.shape === "burst" && !posInt(m.rangeFeet)) p.push(`${w}: a burst needs rangeFeet`);
      if (m.shape === "cone" && m.rangeFeet !== undefined) p.push(`${w}: a cone starts at the caster and has no rangeFeet`);
      p.push(...sizeProblems(m.size, `${w}.size`), ...damageProblems(m.damage, `${w}.damage`));
    });
    return p;
  }
  if (!posInt(e.rangeFeet)) p.push("rangeFeet must be a positive integer");
  p.push(...sizeProblems(e.burst, "burst"));
  if (e.damageByActions !== undefined) {
    if (e.damage !== undefined) return [...p, "damageByActions replaces damage: give one form"];
    if (!Array.isArray(e.damageByActions) || !e.damageByActions.length) return [...p, "damageByActions must be a non-empty list"];
    const seen = new Set();
    e.damageByActions.forEach((a, i) => {
      const w = `damageByActions[${i}]`;
      if (!isObj(a)) return p.push(`${w} must be an object`);
      noExtra(a, ["actions", "damage"], w, p);
      if (![1, 2, 3].includes(a.actions)) p.push(`${w}.actions must be 1, 2 or 3`);
      else if (seen.has(a.actions)) p.push(`${w}: duplicate actions`);
      else seen.add(a.actions);
      p.push(...damageProblems(a.damage, `${w}.damage`));
    });
    return p;
  }
  p.push(...damageProblems(e.damage, "damage"));
  return p;
}

/** #3718: the problems with a row's `zone`: exactly `{ difficult: true, durationSeconds: a positive integer }`. */
export function zoneProblems(zone, where = "zone") {
  if (!isObj(zone)) return [`${where} must be { difficult: true, durationSeconds }`];
  const p = [];
  noExtra(zone, ["difficult", "durationSeconds"], where, p);
  if (zone.difficult !== true) p.push(`${where}.difficult must be true`);
  if (!posInt(zone.durationSeconds)) p.push(`${where}.durationSeconds must be a positive integer`);
  return p;
}

/** #3726: the problems with a row's `iwr`: exactly `{ weakerOf: [physical types] }`, a non-empty duplicate-free subset ("uses the weaker of its resistance or immunity to piercing or bludgeoning damage"). */
export const PHYSICAL_DAMAGE_TYPES = Object.freeze(["bludgeoning", "piercing", "slashing"]);
function iwrProblems(iwr) {
  if (!isObj(iwr)) return ["iwr must be { weakerOf: [damage types] }"];
  const p = [];
  noExtra(iwr, ["weakerOf"], "iwr", p);
  const list = iwr.weakerOf;
  if (!Array.isArray(list) || !list.length) p.push("iwr.weakerOf must be a non-empty list of physical damage types");
  else {
    for (const t of list) if (!PHYSICAL_DAMAGE_TYPES.includes(t)) p.push(`iwr.weakerOf: ${JSON.stringify(t)} is not a physical damage type (${PHYSICAL_DAMAGE_TYPES.join("/")})`);
    if (new Set(list).size !== list.length) p.push("iwr.weakerOf must not repeat a type");
  }
  return p;
}

function rowProblems(e) {
  const p = [];
  if (!isObj(e)) return ["row must be an object"];
  noExtra(e, ["name", "descriptionHash", "rangeFeet", "burst", "save", "damage", "recharge", "gmNote", "rangeBonus", "after", "riders", "modes", "damageByActions", "saveModifier", "frequency", "splash", "zone", "iwr"], "row", p);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  p.push(...shapeProblems(e));
  if (!isObj(e.save)) p.push("save must be { type, dc }");
  else {
    noExtra(e.save, ["type", "dc"], "save", p);
    if (!SAVES.includes(e.save.type)) p.push(`save.type must be one of ${SAVES.join("/")} (the save is always basic here)`);
    if (!posInt(e.save.dc)) p.push("save.dc must be a positive integer");
  }
  if (e.frequency !== undefined) { // #3653: a row-only use frequency (an item with none of its own)
    const f = rowFrequencyProblem(e.frequency);
    if (f) p.push(f);
    else noExtra(e.frequency, ["max", "per"], "frequency", p);
  }
  // #3647: the optional riders
  if (e.recharge !== undefined) {
    if (!isObj(e.recharge)) p.push("recharge must be { dice }");
    else {
      noExtra(e.recharge, ["dice"], "recharge", p);
      if (!RECHARGE_RE.test(String(e.recharge.dice))) p.push("recharge.dice must be one NdM term like 1d4");
    }
  }
  if (e.saveModifier !== undefined) {
    // #3650: a conditional modifier on the target's own save (Reflective Arrows: -1 circumstance in bright light)
    if (!isObj(e.saveModifier)) p.push("saveModifier must be an object");
    else {
      noExtra(e.saveModifier, ["value", "type", "when"], "saveModifier", p);
      if (!Number.isInteger(e.saveModifier.value) || e.saveModifier.value === 0) p.push("saveModifier.value must be a non-zero integer");
      if (!["status", "circumstance", "item", "untyped"].includes(e.saveModifier.type)) p.push("saveModifier.type must be status, circumstance, item or untyped");
      if (e.saveModifier.when !== SAVE_MODIFIER_WHEN) p.push(`saveModifier.when must be "${SAVE_MODIFIER_WHEN}"`);
    }
  }
  if (e.splash !== undefined) {
    // #3652: the ring of creatures just outside the burst (Rain of Fire): one roll, no save, no scaling
    if (!Array.isArray(e.splash) || !e.splash.length) p.push("splash must be a non-empty list");
    else e.splash.forEach((sp, i) => {
      const w = `splash[${i}]`;
      if (!isObj(sp)) return p.push(`${w} must be an object`);
      noExtra(sp, ["formula", "type", "feet"], w, p);
      if (!DAMAGE_RE.test(String(sp.formula)) && !FLAT_RE.test(String(sp.formula))) p.push(`${w}.formula must be dice or a whole number`);
      if (!DAMAGE_TYPES.includes(sp.type)) p.push(`${w}.type must be a damage type`);
      if (!posInt(sp.feet) || sp.feet % 5 !== 0) p.push(`${w}.feet must be a positive multiple of 5`);
    });
  }
  if (e.zone !== undefined) { // #3718
    p.push(...zoneProblems(e.zone, "zone"));
    if (e.modes !== undefined) p.push("zone needs a burst row (a row with alternative areas has no one burst to centre it on)");
  }
  if (e.iwr !== undefined) p.push(...iwrProblems(e.iwr)); // #3726
  if (e.riders !== undefined) p.push(...riderProblems(e.riders, "riders")); // #3649
  if (hasHold(e.riders) && e.zone === undefined) p.push("a hold rider needs a zone (the Region that ends the hold)"); // #3718
  if (e.gmNote !== undefined && !GM_NOTES.includes(e.gmNote)) p.push(`gmNote must be one of ${GM_NOTES.join("/")}`);
  if (e.rangeBonus !== undefined) {
    if (!isObj(e.rangeBonus)) p.push("rangeBonus must be { feet, when }");
    else {
      noExtra(e.rangeBonus, ["feet", "when"], "rangeBonus", p);
      if (!posInt(e.rangeBonus.feet)) p.push("rangeBonus.feet must be a positive integer");
      if (e.rangeBonus.when !== "userAbove") p.push('rangeBonus.when must be "userAbove"');
    }
  }
  if (e.after !== undefined) {
    if (!isObj(e.after)) p.push("after must be { move }");
    else {
      noExtra(e.after, ["move"], "after", p);
      const m = e.after.move;
      if (!isObj(m)) p.push("after.move must be { feet, toward }");
      else {
        noExtra(m, ["feet", "toward"], "after.move", p);
        if (!posInt(m.feet) || m.feet % 5 !== 0) p.push("after.move.feet must be a positive multiple of 5");
        if (m.toward !== "burstCenter") p.push('after.move.toward must be "burstCenter"');
      }
    }
  }
  return p;
}

/** #3648: the row with every `whenSquaresAtMost` read as `whenSegmentsAtMost` (squares / 4), so `burstFeetFor` and the executor only ever see segments. */
function normaliseBurst(e) {
  const segs = (list) => (list.some((b) => b.whenSquaresAtMost !== undefined) ? list.map((b) => (b.whenSquaresAtMost === undefined ? b : { feet: b.feet, whenSegmentsAtMost: b.whenSquaresAtMost / SQUARES_PER_SEGMENT })) : list);
  if (e.modes) return { ...e, modes: e.modes.map((m) => ({ ...m, size: segs(m.size) })) }; // #3650
  return e.burst.some((b) => b.whenSquaresAtMost !== undefined) ? { ...e, burst: segs(e.burst) } : e;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate row is dropped with a problem; the rest still load.
 * Mirrors data/schema/npc-basic-burst-saves.schema.json. */
export function validateBasicBurstTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = rowProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    pins.add(pin);
    entries.push(normaliseBurst(e));
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no rows; failures are not cached. */
export async function loadBasicBurstTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-basic-burst-saves.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateBasicBurstTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #3481: skipping basic-burst table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #3481: basic-burst table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadBasicBurstTable` has resolved. */
export function getBasicBurstTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setBasicBurstTable(entries) {
  TABLE_CACHE = entries;
}

/** The row whose name and description hash both match `item`, or null. */
export function basicBurstEntryFor(item, table = getBasicBurstTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** The burst's size in feet at `segments`: the smallest `feet` among the conditional entries whose `whenSegmentsAtMost` is at least `segments`, else the
 * unconditional entry. A null or unreadable segment count (a non-troop, thresholds not derived) is the larger, unconditional burst. */
export function burstFeetFor(row, segments) {
  const base = row.burst.find((b) => b.whenSegmentsAtMost === undefined);
  if (!Number.isFinite(segments)) return base.feet;
  const shrunk = row.burst.filter((b) => b.whenSegmentsAtMost !== undefined && segments <= b.whenSegmentsAtMost).map((b) => b.feet);
  return shrunk.length ? Math.min(...shrunk) : base.feet;
}

/** The damage lines that hit `targetActor`: a line with `onlyTraits` only when the live `system.traits.value` (an Array; a Set is read too) holds one
 * of them. Copies; never throws (an unreadable actor has no traits, so no limited line applies). */
export function damageLinesFor(row, targetActor, { hiddenFromTarget = false } = {}) {
  let traits;
  try {
    traits = new Set(Array.from(targetActor?.system?.traits?.value ?? []));
  } catch {
    traits = new Set();
  }
  return row.damage
    .filter((d) => (d.precision ? hiddenFromTarget : !d.onlyTraits || d.onlyTraits.some((t) => traits.has(t)))) // #3647: a precision line only against a target the user is hidden from
    .map((d) => (d.precision ? { formula: d.formula, type: d.type, precision: true } : d.persistent ? { formula: d.formula, type: d.type, persistent: true } : { formula: d.formula, type: d.type }));
}

/** #3647: the dice of the row's recharge ("1d4": "can't use X again for 1d4 rounds"), or null. */
export const rechargeFormulaOf = (row) => row?.recharge?.dice ?? null;

/** #3647: the ability's range at `{ userElevation, targetElevation }`: the base, plus `rangeBonus.feet` when both are finite and the user is higher. */
export function rangeFeetFor(row, { userElevation, targetElevation } = {}) {
  const above = Number.isFinite(userElevation) && Number.isFinite(targetElevation) && userElevation > targetElevation;
  return row.rangeFeet + (row.rangeBonus?.when === "userAbove" && above ? row.rangeBonus.feet : 0);
}

/** #3650: how many alternative areas the row has (1 for a plain row). */
export const modeCountOf = (row) => (Array.isArray(row?.modes) ? row.modes.length : 1);

/**
 * #3729: whether mode `modeIndex` of `row` applies in `state` (`{ cloak }`, whether the user's Cloak of High Tide is active): a mode with no `when` always
 * does, one with `when: { cloak }` only while the state matches, a missing mode never. A plain row has one mode and no condition. The caller reads the
 * state (cloakActive), so this file stays pure.
 */
export function modeApplies(row, modeIndex, { cloak = false } = {}) {
  if (!row) return false;
  if (!Array.isArray(row.modes)) return modeIndex === 0;
  const m = row.modes[modeIndex];
  return Boolean(m) && (m.when?.cloak === undefined || m.when.cloak === cloak);
}

/** #3650: the damage-by-actions costs a row offers (`[1, 2, 3]` entries it lists), or `[null]` for a row with one damage list. */
export const actionChoicesOf = (row) => (Array.isArray(row?.damageByActions) ? row.damageByActions.map((a) => a.actions) : [null]);

/**
 * #3650: the row as ONE flat mode, the shape the rest of the family already reads (`rangeFeet`, `burst`, `damage`, plus `shape`): mode `modeIndex` of a
 * `modes` row, and the damage of `actions` for a `damageByActions` row. A plain row is itself (shape "burst"). Null when the index or the action count
 * names nothing (the row changed since the offer: a stale candidate is a no-op). A cone's `rangeFeet` is absent and `burst` is its length.
 */
export function entryForMode(row, modeIndex = 0, actions = null) {
  if (!row) return null;
  if (Array.isArray(row.modes)) {
    const m = row.modes[modeIndex];
    if (!m) return null;
    const { modes, ...rest } = row;
    return { ...rest, shape: m.shape, ...(m.rangeFeet !== undefined ? { rangeFeet: m.rangeFeet } : {}), burst: m.size, damage: m.damage };
  }
  if (modeIndex !== 0) return null;
  if (Array.isArray(row.damageByActions)) {
    const a = row.damageByActions.find((x) => x.actions === actions);
    if (!a) return null;
    const { damageByActions, ...rest } = row;
    return { ...rest, shape: "burst", damage: a.damage };
  }
  return actions === null ? { ...row, shape: "burst" } : null;
}

/** #3650: the modifier to put on one target's save, `{ value, type }`, or null: only when the row has one and the target is in bright light (`brightLight` true; false or unreadable is no modifier). */
export function saveModifierFor(row, { brightLight } = {}) {
  const m = row?.saveModifier;
  return m && m.when === SAVE_MODIFIER_WHEN && brightLight === true ? { value: m.value, type: m.type } : null;
}

/** #3652: the types a type-choice line offers: the item's own selection when it is one of the choices, else every choice; a plain line gives its own type. */
export function choiceTypesFor(line, selection) {
  if (!Array.isArray(line?.typeChoices)) return [line?.type];
  return typeof selection === "string" && line.typeChoices.includes(selection) ? [selection] : [...line.typeChoices];
}

/** #3652: how a basic save scales a persistent part: none on a critical success, half on a success, full on a failure, double on a critical failure. */
export const persistentScale = (outcome) => ({ criticalSuccess: 0, success: 0.5, failure: 1, criticalFailure: 2 })[outcome] ?? 1;

/**
 * #3652: the entry with each type-choice line fixed to the item's own selection (`selectionOf(choiceFlag)`), or null when a selection is unset or not one of
 * the line's choices: no guess and no row use then (the caller says so). A plain entry comes back as is.
 */
export function resolveChoices(entry, selectionOf) {
  if (!entry || !entry.damage.some((d) => d.typeChoices)) return entry;
  const damage = [];
  for (const d of entry.damage) {
    if (!d.typeChoices) {
      damage.push(d);
      continue;
    }
    const picked = choiceTypesFor(d, selectionOf(d.choiceFlag));
    if (picked.length !== 1) return null;
    const { typeChoices, choiceFlag, ...rest } = d;
    damage.push({ ...rest, type: picked[0] });
  }
  return { ...entry, damage };
}

/**
 * #3652: a persistent line's formula as the system scales it by the save (`alter`: "0.5 * 1d4", "2 * 1d4"; a basic save: none on a critical success,
 * half, full, double), or null when nothing is dealt (a critical success, or a flat amount whose scaled value rounds down to 0, the system's own result).
 */
export function scaledPersistentFormula(formula, scale) {
  if (!(scale > 0)) return null;
  if (scale === 1) return formula;
  if (FLAT_RE.test(String(formula))) {
    const n = Math.floor(Number(formula) * scale);
    return n >= 1 ? String(n) : null;
  }
  return `${scale} * ${formula}`;
}
