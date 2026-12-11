/**
 * #1699: abilities an NPC uses when their Trigger happens, as free actions
 * that do not spend the reaction: Never Fall, Lifedrinker, Thus Always to
 * Tyrants, Numbing Strike, Warded Casting, Pallid Curse. This module holds the
 * pure helpers (Warded Casting's type choice, Never Fall's once-a-day flag, the
 * in-memory note of who last damaged a creature) and the reviewed table
 * data/npc-trigger-abilities.json, pinned to each item's own text by
 * `descriptionHash`; a changed text disables only that entry. Shaped like
 * npc-event-history.mjs. Pure apart from the table load and the actor flag.
 */
import { descriptionHash, LINKED_EFFECT_UUID_RE } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The triggers a table entry may name (the first two exist in npc-reactions.mjs, the rest are #1699's emitters). */
export const TRIGGERS = Object.freeze(["reducedToZero", "died", "ownStrikeHit", "ownSpellCast", "ownDamageDealt"]);

/** Items deliberately never offered, with why. Warning Hoot, Read the Cards, Blood Soak, Bloodletting, Unleash Psyche, Debilitating Strike and Precise Debilitations belong to other tickets. */
export const LEFT_OUT = Object.freeze([
  { name: "Recovery", reason: "the Spiral Seal is a hazard, not a creature combatant, so the reaction framework never reacts for it, and its data has no broken threshold field to test 'above its Broken Threshold' against" },
  { name: "Absorb Sin", reason: "it needs a creature the atrixyl can smell with its true sin scent, and the item leaves which creatures are sinful to the GM; evaluating it would mean inventing a sin test" },
  { name: "Chemical Fertilizer", reason: "its trigger is a creature Activating or being hit by an item with the alchemical trait, and the module holds no alchemical-item activation or alchemical trait on an item hit" },
  { name: "Primal Sink", reason: "its trigger is a save against a primal effect, and the module holds no primal trait on an effect, so the trigger cannot be evaluated" },
  { name: "Shelyn's Thanks", reason: "it is a haunt's trigger on being disabled and gives the Hope or Despair campaign result to the disabler's allies; neither a haunt being disabled nor that result is modelled, so it cannot be evaluated" },
  { name: "Ancestral Response", reason: "its trigger is a creature on the Material Plane calling out for Sie Goluo and it teleports him there; a call out and the plane-crossing arrival cannot be evaluated" },
]);

export const NEVER_FALL_SECONDS = 86400;
const WARD_TYPES = Object.freeze(["acid", "cold", "electricity", "fire"]);

/**
 * Warded Casting's resistance type: the one of acid/cold/electricity/fire that
 * most of the reactor's opponents can deal with a Strike. `opponentStrikeTypes`
 * is one list of Strike damage types per opponent. Ties go to the earlier type
 * in acid, cold, electricity, fire order; no data falls back to fire. Casters'
 * spell damage is not counted (it is not readable without casting).
 */
export function chooseWardType(opponentStrikeTypes) {
  const counts = new Map(WARD_TYPES.map((t) => [t, 0]));
  for (const types of Array.isArray(opponentStrikeTypes) ? opponentStrikeTypes : []) {
    for (const t of new Set(Array.isArray(types) ? types : [])) if (counts.has(t)) counts.set(t, counts.get(t) + 1);
  }
  let best = "fire";
  let bestN = 0;
  for (const t of WARD_TYPES) {
    const n = counts.get(t);
    if (n > bestN) { best = t; bestN = n; }
  }
  return best;
}

/** Never Fall has no frequency, so a flag holds when it was last used (world seconds). */
export function neverFallAvailable(actor, worldTime) {
  const usedAt = actor?.getFlag?.(MODULE_ID, "neverFall.usedAt");
  if (!Number.isFinite(usedAt)) return true;
  return worldTime - usedAt >= NEVER_FALL_SECONDS;
}

export async function markNeverFall(actor, worldTime) {
  await actor.setFlag(MODULE_ID, "neverFall.usedAt", worldTime);
}

const SOURCES = new Map();

/** Notes who is about to damage `targetActorId`, so the death seam can tell who killed it. */
export function noteDamageSource(targetActorId, { attackerCombatantId, damageTypes, kind }) {
  SOURCES.set(targetActorId, { attackerCombatantId, damageTypes, kind });
}

/** The last noted source of damage to `targetActorId`, cleared on read; null with none. */
export function takeDamageSource(targetActorId) {
  const note = SOURCES.get(targetActorId) ?? null;
  SOURCES.delete(targetActorId);
  return note;
}

export function clearDamageSources() {
  SOURCES.clear();
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const HEAL_RE = /^(?:\d+|\d+d\d+(?:\+\d+)?)$/;
const SAVES = ["fortitude", "reflex", "will"];
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];
const TARGETS = ["target", "alliesInEmanation", "enemiesInEmanation", "self"];
const RELATIONS = ["any", "ally", "enemy"];

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function subjectProblems(s) {
  const p = [];
  if (!isObj(s)) return ["subject must be an object"];
  noExtra(s, ["relation", "killedByReactor", "wasLiving", "levelAtLeast", "levelAtLeastReactor"], "subject", p);
  if (s.relation !== undefined && !RELATIONS.includes(s.relation)) p.push(`subject.relation must be one of ${RELATIONS.join("/")}`);
  for (const k of ["killedByReactor", "wasLiving", "levelAtLeastReactor"]) if (s[k] !== undefined && s[k] !== true) p.push(`subject.${k} must be true`);
  if (s.levelAtLeast !== undefined && !(Number.isInteger(s.levelAtLeast) && s.levelAtLeast >= 0)) p.push("subject.levelAtLeast must be a non-negative integer");
  return p;
}

function effectProblems(e, i) {
  const p = [];
  const w = `effects[${i}]`;
  if (!isObj(e)) return [`${w}: must be an object`];
  noExtra(e, ["uuid", "to", "on", "choose"], w, p);
  if (!(typeof e.uuid === "string" && LINKED_EFFECT_UUID_RE.test(e.uuid))) p.push(`${w}: uuid must be a bestiary-effects item`);
  if (!TARGETS.includes(e.to)) p.push(`${w}: to must be one of ${TARGETS.join("/")}`);
  if (e.on !== undefined && !(Array.isArray(e.on) && e.on.length && e.on.every((d) => DEGREES.includes(d)))) p.push(`${w}: on must be a non-empty list of degrees`);
  if (e.choose !== undefined && !(isObj(e.choose) && Object.keys(e.choose).length && Object.values(e.choose).every((v) => Number.isFinite(v) || isStr(v)))) p.push(`${w}: choose must map rule-selection flags to values`);
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "trigger", "when", "subject", "healFormula", "standHp", "tempHp", "effects", "save", "resistance", "frequencyKind", "notes", "notesOn", "reviewer", "fixture"], "entry", p);
  if (!/^[a-z0-9-]+\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be <ability-slug>|<creature-slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!TRIGGERS.includes(e.trigger)) p.push(`trigger must be one of ${TRIGGERS.join("/")}`);
  if (e.when !== undefined) {
    if (!isObj(e.when)) p.push("when must be an object");
    else {
      noExtra(e.when, ["offGuardTarget", "damageType", "withinFeet"], "when", p);
      if (e.when.offGuardTarget !== undefined && e.when.offGuardTarget !== true) p.push("when.offGuardTarget must be true");
      if (e.when.damageType !== undefined && !isStr(e.when.damageType)) p.push("when.damageType must be a string");
      if (e.when.withinFeet !== undefined && !posInt(e.when.withinFeet)) p.push("when.withinFeet must be a positive integer");
    }
  }
  if (e.subject !== undefined) p.push(...subjectProblems(e.subject));
  if (e.healFormula !== undefined && !HEAL_RE.test(String(e.healFormula))) p.push("healFormula must be a number or dice formula");
  if (e.standHp !== undefined && !posInt(e.standHp)) p.push("standHp must be a positive integer");
  if (e.tempHp !== undefined && !posInt(e.tempHp)) p.push("tempHp must be a positive integer");
  if (e.effects !== undefined) {
    if (!Array.isArray(e.effects) || !e.effects.length) p.push("effects must be a non-empty list");
    else e.effects.forEach((x, i) => p.push(...effectProblems(x, i)));
  }
  if (e.save !== undefined) {
    if (!isObj(e.save)) p.push("save must be an object");
    else {
      noExtra(e.save, ["stat", "dc", "enemiesOnly"], "save", p);
      if (!SAVES.includes(e.save.stat)) p.push(`save.stat must be one of ${SAVES.join("/")}`);
      if (!posInt(e.save.dc)) p.push("save.dc must be a positive integer");
      if (e.save.enemiesOnly !== undefined && e.save.enemiesOnly !== true) p.push("save.enemiesOnly must be true");
    }
  }
  if (e.resistance !== undefined) {
    const r = e.resistance;
    if (!isObj(r)) p.push("resistance must be an object");
    else {
      noExtra(r, ["amount", "types", "until", "flag"], "resistance", p);
      if (!posInt(r.amount)) p.push("resistance.amount must be a positive integer");
      if (!Array.isArray(r.types) || !r.types.length || !r.types.every(isStr)) p.push("resistance.types must be a non-empty list of strings");
      if (r.until !== "nextTurn") p.push("resistance.until must be nextTurn");
      if (r.flag !== undefined && !isStr(r.flag)) p.push("resistance.flag must be a string");
    }
  }
  if (e.frequencyKind !== undefined && !["flag-day", "item"].includes(e.frequencyKind)) p.push("frequencyKind must be flag-day or item");
  if (e.notes !== undefined && !(Array.isArray(e.notes) && e.notes.length && e.notes.every(isStr))) p.push("notes must be a non-empty list of strings");
  if (e.notesOn !== undefined && !(Array.isArray(e.notesOn) && e.notesOn.length && e.notesOn.every((d) => DEGREES.includes(d)))) p.push("notesOn must be a non-empty list of degrees");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== 0 || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost: 0, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateTriggerTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no trigger ability is offered); failures are not cached. */
export async function loadTriggerTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-trigger-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateTriggerTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1699: skipping trigger-ability table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1699: trigger-ability table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadTriggerTable` has resolved. */
export function getTriggerTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setTriggerTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function matchTriggerEntry(entries, item) {
  if (!item || !Array.isArray(entries) || !entries.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return entries.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

// --- #1699 Task 3: Never Fall at the free death step -----------------------

const NEVER_FALL_NAME = /^Never Fall\b/i;

/**
 * The Never Fall `actor` could use now, or null: an NPC with a Never Fall free
 * action whose reviewed entry (name + description hash) resolves with a
 * positive `standHp`, and no use in the last day. Pure: no writes.
 */
export function neverFallOffer(actor, worldTime, table = getTriggerTable()) {
  if (!actor || actor.type !== "npc" || !neverFallAvailable(actor, worldTime)) return null;
  for (const item of Array.from(actor.items ?? [])) {
    if (item?.type !== "action" || !NEVER_FALL_NAME.test(item.name ?? "")) continue;
    const entry = matchTriggerEntry(table, item);
    if (entry?.trigger === "reducedToZero" && Number.isFinite(entry.standHp) && entry.standHp > 0) {
      const max = Number(actor.system?.attributes?.hp?.max);
      return { neverFall: true, item, entry, standHp: Number.isFinite(max) && max > 0 ? Math.min(max, entry.standHp) : entry.standHp };
    }
  }
  return null;
}

/**
 * Uses Never Fall: the creature remains standing at the entry's `standHp`,
 * the once-a-day flag is set and one chat line is posted. Resolves
 * `{ cancelled: true }`, or `{ cancelled: false }` when not offered or on any
 * failure (the creature then falls normally). Never throws. Spends no reaction.
 */
export async function useNeverFall(actor, name, worldTime) {
  try {
    const offer = neverFallOffer(actor, worldTime);
    if (!offer) return { cancelled: false };
    await actor.update({ "system.attributes.hp.value": offer.standHp });
    await markNeverFall(actor, worldTime);
    const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
    await ChatMessage.create({ content: game.i18n.format("PF2EDC.Dungeon.Combat.NeverFallChat", { name: esc(name ?? actor.name), hp: offer.standHp }) });
    return { cancelled: true };
  } catch (err) {
    console.error(`${MODULE_ID} | #1699: Never Fall failed:`, err?.message ?? err);
    return { cancelled: false };
  }
}

/** Splits reaction options into the free ones (each runs on its own, never
 * spending or needing the reactor's reaction) and the rest. */
export function splitFreeOptions(options) {
  const list = Array.isArray(options) ? options : [];
  return { free: list.filter((o) => o?.def?.free), rest: list.filter((o) => !o?.def?.free) };
}
