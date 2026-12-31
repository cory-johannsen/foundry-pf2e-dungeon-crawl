/**
 * #2382: the reviewed ended-by abilities (pf2e 8.7.2): a condition (or penalty) held on the victim until it Escapes, takes Interact actions
 * or a timer runs out. Hair Snare, Ravenous Earthunholy, Amber Strikes, Cone of Chalk, Viscous Choke, both Stick a Fork in It texts, Web
 * Burst, Hydraulic Asphyxiation, Rootbound and (#1350) Extract Memory (11 rows, 12 texts with the Omox's Smother, which is a row of the grab-save table).
 *
 * The reviewed table (data/npc-ended-by-abilities.json) pins each text by `descriptionHash`: a changed text or name disables only its own row.
 * This file holds the table's validator, loader and matcher and the pure record steps (no Foundry globals, no combat imports: #2388). The record
 * lives in `flags.pf2e-dungeon-crawl.endedBy` on ONE module effect on the victim:
 * `{ key, sourceAbility, source: { combatantId, actorId, itemName }, escape: { dc } | null, interact: { needed, done, by, then } | null,
 * replaces: <row key> | null, grantedItemIds: [condition item ids this use created], airEffectId, outcome }`.
 * `interact.by` is "victim" or "victimOrAdjacent"; `interact.then` is "end" or `{ saveStat, dc, bonus }` (a new save that ends it on a pass).
 * Timers use the module's existing condition expiry (a condition's `durationSeconds`), so there is no timer record here.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const ENDED_BY_FAMILY = "endedBy";
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];

/** OWNER APPROVAL NEEDED: rows whose Escape DC the text does not state. Amber Strikes' Crystallize says "until it Escapes" with no DC; the row uses the
 * ability's own save DC (48), which is a reading, so only the rows listed here may carry `escape.assumed`. Evidence (dispatcher-accepted): the pack's own
 * convention is that the Escape DC equals the ability's save DC (Ravenous Earthunholy writes `/act escape dc=30`, equal to its save DC 30). */
export const ASSUMED_ESCAPE_KEYS = Object.freeze(["ended-by|amber-strikes|sorvuth-ka-086e"]);
/** OWNER APPROVAL NEEDED: rows whose range the text does not state, with the range (feet) the module offers them at. Ravenous Earthunholy says
 * "a mound of grave soil to well up at a creature's feet" with no range; 30 feet is the range of the sibling Viscous Choke and Hydraulic Asphyxiation.
 * The text is silent, so any value is an assumption the owner may change (named here and in the entry notes and the PR). */
export const ASSUMED_RANGE_FEET = Object.freeze({ "ended-by|ravenous-earthunholy|urglid-12f0": 30 });

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const noExtra = (o, keys, where, problems) => {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) problems.push(`${where}: unknown field ${extra.join(", ")}`);
};
const DURATION_WORDS = ["actorNextTurnStart", "actorNextTurnEnd", "untilNextTurn"];

const ENTRY_KEYS = ["key", "name", "descriptionHash", "cost", "save", "shape", "frequency", "rechargeFormula", "requires", "targetFilter", "replaces", "degrees", "options", "gmNotes", "reviewer", "fixture"];
const DEGREE_KEYS = ["none", "conditions", "penalties", "holdBreath", "airLoss", "falls", "endedBy"];
const SAVE_STATS = ["fortitude", "reflex", "will"];

function endedByProblems(eb, where, key, p) {
  if (eb === null) return;
  if (!isObj(eb)) return p.push(`${where}.endedBy must be null or an object`);
  noExtra(eb, ["escape", "interact", "recordSeconds"], `${where}.endedBy`, p);
  if (eb.escape !== null) {
    if (!isObj(eb.escape) || !posInt(eb.escape.dc)) p.push(`${where}.endedBy.escape must be null or { dc }`);
    else {
      noExtra(eb.escape, ["dc", "assumed"], `${where}.endedBy.escape`, p);
      if (eb.escape.assumed !== undefined && !(eb.escape.assumed === true && ASSUMED_ESCAPE_KEYS.includes(key))) p.push(`${where}.endedBy.escape.assumed is only allowed for the rows named in ASSUMED_ESCAPE_KEYS`);
    }
  }
  if (eb.interact !== null) {
    const i = eb.interact;
    if (!isObj(i) || !posInt(i.needed) || !["victim", "victimOrAdjacent"].includes(i.by)) p.push(`${where}.endedBy.interact must be { needed, by: victim|victimOrAdjacent, then }`);
    else if (!(i.then === "end" || (isObj(i.then) && SAVE_STATS.includes(i.then.saveStat) && posInt(i.then.dc) && Number.isInteger(i.then.bonus) && i.then.bonus >= 0)))
      p.push(`${where}.endedBy.interact.then must be "end" or { saveStat, dc, bonus }`);
  }
  if (eb.recordSeconds !== null && !posInt(eb.recordSeconds)) p.push(`${where}.endedBy.recordSeconds must be seconds or null`);
}

function degreeProblems(d, where, key, p) {
  if (!isObj(d)) return p.push(`${where} must be an object`);
  noExtra(d, DEGREE_KEYS, where, p);
  if (typeof d.none !== "boolean") p.push(`${where}.none must be a boolean`);
  if (!Array.isArray(d.conditions)) p.push(`${where}.conditions must be a list`);
  else
    for (const c of d.conditions) {
      if (!isObj(c) || !/^[a-z][a-z-]*$/.test(String(c.slug))) p.push(`${where}: a condition needs a kebab-case slug`);
      else {
        noExtra(c, ["slug", "value", "durationSeconds"], `${where}.conditions`, p);
        if (c.value !== undefined && !posInt(c.value)) p.push(`${where}: condition value must be a positive integer`);
        if (!(c.durationSeconds === null || posInt(c.durationSeconds) || DURATION_WORDS.includes(c.durationSeconds))) p.push(`${where}: condition durationSeconds must be seconds, a duration word or null`);
      }
    }
  if (!Array.isArray(d.penalties)) p.push(`${where}.penalties must be a list`);
  else
    for (const x of d.penalties) {
      if (!isObj(x) || !Array.isArray(x.selectors) || !x.selectors.length || !["circumstance", "status", "item"].includes(x.type) || !Number.isInteger(x.value) || x.value >= 0) p.push(`${where}: a penalty needs selectors, a type and a negative value`);
    }
  if (typeof d.holdBreath !== "boolean") p.push(`${where}.holdBreath must be a boolean`);
  if (d.airLoss !== null && !(isObj(d.airLoss) && /^[1-9]\d?d[1-9]\d?$/.test(String(d.airLoss.formula)) && [1, 2].includes(d.airLoss.multiplier))) p.push(`${where}.airLoss must be null or { formula, multiplier: 1|2 }`);
  if (typeof d.falls !== "boolean") p.push(`${where}.falls must be a boolean`);
  endedByProblems(d.endedBy, where, key, p);
}

function degreesProblems(degrees, where, key, p) {
  if (!isObj(degrees) || !DEGREES.every((d) => d in degrees)) return p.push(`${where} must hold all four degrees`);
  noExtra(degrees, DEGREES, where, p);
  for (const d of DEGREES) degreeProblems(degrees[d], `${where}.${d}`, key, p);
}

const saveProblems = (s, where, p) => {
  if (!isObj(s) || !SAVE_STATS.includes(s.stat) || !posInt(s.dc)) p.push(`${where} must be { stat: fortitude|reflex|will, dc }`);
};

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ENTRY_KEYS, "entry", p);
  if (!/^ended-by\|[a-z0-9-]+\|[a-z0-9-]+-[0-9a-f]{4}$/.test(String(e.key))) p.push("key must be ended-by|<ability-slug>|<creature-slug>-<hash4>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (![1, 2, 3].includes(e.cost)) p.push("cost must be 1, 2 or 3 actions");
  if (!isObj(e.shape) || !["single", "cone"].includes(e.shape.type)) p.push("shape must be { type: single|cone, rangeFeet }");
  else if (e.shape.rangeFeet === null) {
    if (!(e.requires === "lastStrike" || e.key in ASSUMED_RANGE_FEET)) p.push("shape.rangeFeet may be null only for a lastStrike row or a row named in ASSUMED_RANGE_FEET");
  } else if (!(Number.isInteger(e.shape.rangeFeet) && e.shape.rangeFeet >= 5)) p.push("shape.rangeFeet must be a whole number of feet (5 or more)");
  if (e.frequency !== null && !(isObj(e.frequency) && posInt(e.frequency.max) && e.frequency.per === "day")) p.push("frequency must be null or { max, per: day }");
  if (e.rechargeFormula !== null && !/^[1-9]\d?d[1-9]\d?$/.test(String(e.rechargeFormula))) p.push("rechargeFormula must be null or dice like 1d4");
  if (![null, "lastStrike", "notFlying", "submergedBreathHolding", "helplessTarget"].includes(e.requires)) p.push("requires must be null, lastStrike, notFlying, submergedBreathHolding or helplessTarget");
  if (![null, "airBreathing"].includes(e.targetFilter)) p.push("targetFilter must be null or airBreathing");
  if (typeof e.replaces !== "boolean") p.push("replaces must be a boolean");
  if (!Array.isArray(e.gmNotes) || !e.gmNotes.every(isStr)) p.push("gmNotes must be a list of notes");
  if (e.options === null) {
    saveProblems(e.save, "save", p);
    degreesProblems(e.degrees, "degrees", e.key, p);
  } else {
    if (e.save !== null || e.degrees !== null) p.push("a row with options carries its save and degrees on each option");
    if (!Array.isArray(e.options) || e.options.length < 2) p.push("options must list at least two options");
    else
      e.options.forEach((o, i) => {
        const w = `options[${i}]`;
        if (!isObj(o)) return p.push(`${w} must be an object`);
        noExtra(o, ["id", "name", "skipIf", "save", "degrees"], w, p);
        if (!/^[a-z][a-z-]*$/.test(String(o.id)) || !isStr(o.name)) p.push(`${w} needs an id and a name`);
        if (!(o.skipIf === null || /^[a-z][a-z-]*$/.test(String(o.skipIf)))) p.push(`${w}.skipIf must be null or a condition slug`);
        if (o.save !== null) saveProblems(o.save, `${w}.save`, p);
        degreesProblems(o.degrees, `${w}.degrees`, e.key, p);
      });
  }
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } with the entry's own values");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate row is dropped with a problem; the rest still load.
 * Mirrors data/schema/npc-ended-by-abilities.schema.json. */
export function validateEndedByTable(raw) {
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
export async function loadEndedByTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-ended-by-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateEndedByTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2382: skipping ended-by table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2382: ended-by table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadEndedByTable` has resolved. */
export function getEndedByTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setEndedByTable(entries) {
  TABLE_CACHE = entries;
}

/** The row whose name and description hash both match `item`, or null. A changed text matches no row. */
export function endedByEntryFor(item, table = getEndedByTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** The ended-by record on an effect (a document or a source), or null. */
export function endedByOf(effect) {
  const rec = effect?.flags?.[MODULE_ID]?.endedBy ?? effect?.getFlag?.(MODULE_ID, "endedBy");
  return isObj(rec) ? rec : null;
}

/**
 * Counts one Interact toward the record: `done + 1`, never past `needed`. `finished` is true once the count reaches `needed`, and `followUp` is
 * then the row's `then` ("end", or `{ saveStat, dc, bonus }` for a new save). A record with no Interact count (or an unreadable one) never
 * finishes. The input record is not changed.
 */
export function interactStep(record) {
  const i = record?.interact;
  if (!isObj(i) || !posInt(i.needed)) return { record, finished: false, followUp: null };
  const done = Math.min(i.needed, (Number(i.done) || 0) + 1);
  const finished = done >= i.needed;
  return { record: { ...record, interact: { ...i, done } }, finished, followUp: finished ? i.then : null };
}

const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);

/**
 * Whether the effect still holds its victim: not expired, and, when the use created conditions, at least one of them is still on the actor (the
 * module's condition expiry or the GM may have taken them). A record that granted nothing (a penalty, a breath hold) holds while the effect is there.
 */
export function endedByLive(actor, effect) {
  const rec = endedByOf(effect);
  if (!rec || effect?.isExpired) return false;
  const granted = list(rec.grantedItemIds);
  if (!granted.length) return true;
  const present = new Set(list(actor?.itemTypes?.condition).map((c) => c?.id));
  return granted.some((id) => present.has(id));
}

/** The live effects on `actor` carrying an ended-by record, in the order the actor lists them. */
export const endedByEffects = (actor) => list(actor?.itemTypes?.effect).filter((e) => endedByOf(e) && endedByLive(actor, e));

/** The first live effect on `actor` that an Escape can end (its record carries an Escape DC), or null. */
export const escapeEffectOf = (actor) => endedByEffects(actor).find((e) => endedByOf(e).escape) ?? null;

/**
 * Ends an ended-by effect: deletes the record effect and ONLY the condition items this use created (`grantedItemIds`), never another source's
 * Immobilized. Items already gone are skipped. Never throws; returns the ids it deleted.
 */
export async function freeEndedBy(actor, effect) {
  try {
    const rec = endedByOf(effect);
    const present = new Set([...list(actor?.itemTypes?.condition), ...list(actor?.itemTypes?.effect)].map((i) => i?.id));
    const ids = [effect?.id, ...list(rec?.grantedItemIds)].filter((id) => id && present.has(id));
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
    // #4393/#4448: a troop is one creature: freeing it frees EVERY segment of this source. The record names each segment's own granted conditions by SEGMENT TOKEN id (the
    // segments' synthetic actors share the base actor's id, and the copied record carries the first segment's ids), and each other segment's copy of the effect goes too.
    const bySegment = rec?.grantedBySegment ?? {};
    const own = list(bySegment[actor?.token?.id]);
    const ownHere = new Set(list(actor?.itemTypes?.condition).map((i) => i?.id));
    const ownGone = own.filter((id) => ownHere.has(id) && !ids.includes(id));
    if (ownGone.length) await actor.deleteEmbeddedDocuments("Item", ownGone);
    for (const other of list(actor?.otherSegments)) {
      const mine = list(bySegment[other?.token?.id]);
      const present2 = new Set([...list(other?.itemTypes?.condition), ...list(other?.itemTypes?.effect)].map((i) => i?.id));
      const copies = list(other?.itemTypes?.effect).filter((e) => { const r = endedByOf(e); return r && r.key === rec?.key && r.source?.combatantId === rec?.source?.combatantId; }).map((e) => e.id);
      const gone = [...new Set([...mine, ...copies])].filter((id) => id && present2.has(id));
      if (gone.length) await other.deleteEmbeddedDocuments("Item", gone);
    }
    return ids;
  } catch (err) {
    console.error(`${MODULE_ID} | #2382: ending ${effect?.name ?? "an ended-by effect"} failed:`, err?.message ?? err);
    return [];
  }
}
