/**
 * #2381: the reviewed ongoing-effect abilities (pf2e 8.7.2), groups A to C: effects with an unlimited duration, a stacking value, a repeat
 * save or an extension on reuse (Braincloud, Dancer's Curse, Dreadful Prediction, Vanth's Curse, Isolating Words, Hurtful Critique, Wrath
 * of Fate, Lamia's and Matriarch's Caress, Beckoning Call, Worm Trill, Fiddle).
 *
 * The reviewed table (data/npc-ongoing-effects.json) pins each text by `descriptionHash`: a changed text or name disables only its own row.
 * This file holds the table's validator, loader and matcher and the pure record maths (no Foundry globals): `stackStep` (a stacking value
 * rises on a failed save, capped), `decayStep` (it falls by 1 at each decay step of world time and ends at 0), `extendStep` (a reuse extends
 * the effect by rounds) and `saveDue` (a repeat save is due at or after its time). The record itself lives in
 * `flags.pf2e-dungeon-crawl.ongoing` on a module effect:
 * `{ key, sourceAbility, sourceCombatantId, sourceActorId, save: { stat, dc }, grants: [{ slug, value }], expiresAt (world seconds, null =
 * unlimited), nextSaveAt, decay: { everySeconds, nextAt } | null, maxValue, extendRounds, immuneUntil }`. The time base is world time
 * (`game.time.worldTime`), an owner-review point of the spec. A record also carries `outcome` (the degree it was made at), `freeAtEndOf` (a
 * combatant id: freed at the end of that combatant's turn) and `attackSave` (a new Will save is due at the start of the carrier's next turn).
 * This module never imports dungeon-combat.mjs (#2388).
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const ROUND_SECONDS = 6;
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];

/** The groups whose executor exists: A (a repeat save ends it), B (a stacking, decaying value) and C (an extension on reuse, a compulsion). */
export const OFFERED_GROUPS = ["A", "B", "C"];

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const noExtra = (o, keys, where, problems) => {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) problems.push(`${where}: unknown field ${extra.join(", ")}`);
};

const ENTRY_KEYS = ["key", "name", "descriptionHash", "group", "cost", "save", "shape", "shapes", "frequency", "rechargeFormula", "excludeTraits", "excludeNames", "degrees", "repeat", "stack", "dyingRaise", "extend", "compulsion", "attacked", "curse", "effectUuid", "check", "gmNotes", "reviewer", "fixture"];
const DEGREE_KEYS = ["none", "conditions", "penalties", "immuneSeconds", "recordSeconds"];

function degreeProblems(d, where, p) {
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
        if (!(c.durationSeconds === null || posInt(c.durationSeconds))) p.push(`${where}: condition durationSeconds must be seconds or null`);
      }
    }
  if (!Array.isArray(d.penalties)) p.push(`${where}.penalties must be a list`);
  else
    for (const x of d.penalties) {
      if (!isObj(x) || !Array.isArray(x.selectors) || !x.selectors.length || !["circumstance", "status", "item"].includes(x.type) || !Number.isInteger(x.value) || x.value >= 0 || !posInt(x.durationSeconds))
        p.push(`${where}: a penalty needs selectors, a type, a negative value and durationSeconds`);
    }
  if (!(d.immuneSeconds === null || posInt(d.immuneSeconds))) p.push(`${where}.immuneSeconds must be seconds or null`);
  if (d.recordSeconds !== undefined && !(d.recordSeconds === null || posInt(d.recordSeconds))) p.push(`${where}.recordSeconds must be seconds or null`);
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ENTRY_KEYS, "entry", p);
  if (!/^ongoing\|[a-z0-9-]+\|[a-z0-9-]+-[0-9a-f]{4}$/.test(String(e.key))) p.push("key must be ongoing|<ability-slug>|<creature-slug>-<hash4>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!["A", "B", "C"].includes(e.group)) p.push("group must be A, B or C");
  if (![1, 2, 3].includes(e.cost)) p.push("cost must be 1, 2 or 3 actions");
  if (!isObj(e.save) || e.save.stat !== "will" || !posInt(e.save.dc)) p.push("save must be { stat: will, dc }");
  const shapeOk = (s) => isObj(s) && ["single", "cone", "emanation", "line"].includes(s.type) && Number.isInteger(s.rangeFeet) && s.rangeFeet >= 5;
  if (!shapeOk(e.shape)) p.push("shape must be { type: single|cone|emanation|line, rangeFeet }");
  // #2764: a text that gives a choice of areas (Spray Pollen: "either a 30-foot line or a 15-foot cone") lists them; the AI uses whichever catches more.
  if (e.shapes !== undefined && !(Array.isArray(e.shapes) && e.shapes.length >= 2 && e.shapes.every((s) => shapeOk(s) && ["cone", "line"].includes(s.type)) && shapeOk(e.shape) && e.shapes.some((s) => s.type === e.shape.type && s.rangeFeet === e.shape.rangeFeet))) p.push("shapes must be a list of two or more { type: cone|line, rangeFeet } that includes the entry's own shape");
  if (e.frequency !== null && !(isObj(e.frequency) && posInt(e.frequency.max) && ["round", "day"].includes(e.frequency.per))) p.push("frequency must be null or { max, per: round|day }");
  if (e.rechargeFormula !== null && !/^[1-9]\d?d[1-9]\d?$/.test(String(e.rechargeFormula))) p.push("rechargeFormula must be null or dice like 1d4");
  if (!Array.isArray(e.excludeTraits) || !e.excludeTraits.every(isStr)) p.push("excludeTraits must be a list of traits");
  if (!Array.isArray(e.excludeNames) || !e.excludeNames.every(isStr)) p.push("excludeNames must be a list of lower-case creature names (a kind the text excludes that has no trait, like the frost worm)");
  if (!isObj(e.degrees) || !DEGREES.every((d) => d in e.degrees)) p.push("degrees must hold all four degrees");
  else {
    noExtra(e.degrees, DEGREES, "degrees", p);
    for (const d of DEGREES) degreeProblems(e.degrees[d], `degrees.${d}`, p);
  }
  // #2764: or { atTurnEnd: true }, a new save at the end of each of the carrier's own turns (Spray Pollen)
  if (e.repeat !== null && !(isObj(e.repeat) && ((Object.keys(e.repeat).length === 1 && posInt(e.repeat.everySeconds)) || (Object.keys(e.repeat).length === 1 && e.repeat.atTurnEnd === true)))) p.push("repeat must be null, { everySeconds } or { atTurnEnd: true }");
  if (e.stack !== null && !(isObj(e.stack) && posInt(e.stack.onFailure) && posInt(e.stack.onCriticalFailure) && posInt(e.stack.max) && posInt(e.stack.decayEverySeconds))) p.push("stack must be null or { onFailure, onCriticalFailure, max, decayEverySeconds }");
  if (e.dyingRaise !== null && !(isObj(e.dyingRaise) && isStr(e.dyingRaise.slug) && posInt(e.dyingRaise.max))) p.push("dyingRaise must be null or { slug, max }");
  if (e.extend !== null && !(isObj(e.extend) && posInt(e.extend.rounds) && typeof e.extend.resave === "boolean" && (e.extend.laterRoundsOnly === undefined || typeof e.extend.laterRoundsOnly === "boolean") && Object.keys(e.extend).every((k) => ["rounds", "resave", "laterRoundsOnly"].includes(k)))) p.push("extend must be null or { rounds, resave } (laterRoundsOnly optional)");
  if (e.compulsion !== null && !(isObj(e.compulsion) && ["moveToward", "attackTarget"].includes(e.compulsion.kind))) p.push("compulsion must be null or { kind: moveToward|attackTarget }");
  // #2765: `check` (optional) is a Deception check against the target's Perception DC that decides the degree INSTEAD of the Will save (False Foe);
  // the entry's `save` is then the later Will save. Such an entry is run by false-foe.mjs, never by the generic executor.
  if (e.check !== undefined && !(isObj(e.check) && e.check.skill === "deception" && e.check.against === "perception")) p.push("check must be { skill: deception, against: perception }");
  // #2764: `by: "anyone"` -- a hostile action by anyone against the carrier or its allies (an attack roll, the only hostile action the module sees); the default is the source's own attack
  // #2765: `trigger` says what the rule reacts to (default "attack": the source attacks the carrier; "damage": the carrier takes any damage); `immuneOnFree`
  // is the immunity (seconds) a failure that damage frees is given, so it needs `failure: "free"`.
  if (e.attacked !== null && !(isObj(e.attacked) && ["free", "freeAtEndOfSourceTurn"].includes(e.attacked.failure) && ["keep", "saveNextTurn"].includes(e.attacked.criticalFailure) && (e.attacked.by === undefined || e.attacked.by === "anyone"))) p.push("attacked must be null or { failure: free|freeAtEndOfSourceTurn, criticalFailure: keep|saveNextTurn, by?: anyone }");
  else if (e.attacked !== null) {
    noExtra(e.attacked, ["failure", "criticalFailure", "by", "trigger", "immuneOnFree"], "attacked", p);
    if (e.attacked.trigger !== undefined && !["attack", "damage"].includes(e.attacked.trigger)) p.push("attacked.trigger must be attack or damage");
    if (e.attacked.immuneOnFree !== undefined && !(posInt(e.attacked.immuneOnFree) && e.attacked.failure === "free")) p.push("attacked.immuneOnFree must be seconds and needs attacked.failure free");
  }
  if (e.curse !== null && !(isObj(e.curse) && typeof e.curse.suppressible === "boolean")) p.push("curse must be null or { suppressible }");
  if (e.effectUuid !== null && !/^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/.test(String(e.effectUuid))) p.push("effectUuid must be null or a bestiary-effects item link by id");
  if (!Array.isArray(e.gmNotes) || !e.gmNotes.every(isStr)) p.push("gmNotes must be a list of notes");
  // An entry that keeps a module effect (a repeat save, a stack, a dying rule, the curse trait, an extension, a granted effect) states how long
  // that effect lasts for every degree that hits.
  if ((e.repeat || e.stack || e.dyingRaise || e.curse || e.extend || e.compulsion || e.attacked || e.effectUuid) && isObj(e.degrees))
    for (const d of DEGREES) if (isObj(e.degrees[d]) && e.degrees[d].none === false && e.degrees[d].recordSeconds === undefined) p.push(`degrees.${d}.recordSeconds required (the record's duration)`);
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } with the entry's own values");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load.
 * Mirrors data/schema/npc-ongoing-effects.schema.json. */
export function validateOngoingTable(raw) {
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
export async function loadOngoingTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-ongoing-effects.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateOngoingTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2381: skipping ongoing-effects table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2381: ongoing-effects table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadOngoingTable` has resolved. */
export function getOngoingTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setOngoingTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. A changed text matches no entry. */
export function ongoingEntryFor(item, table = getOngoingTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** `ongoingEntryFor`, but only for a row whose group has an executor (OFFERED_GROUPS): the dispatcher and the report-only save reader both
 * ask this, so a text whose group is not built yet stays with the reader that offered it before. */
export function ongoingOffered(item, table = getOngoingTable()) {
  const entry = ongoingEntryFor(item, table);
  return entry && OFFERED_GROUPS.includes(entry.group) ? entry : null;
}

/** The ongoing record on an effect (a document or a source), or null. */
export function ongoingOf(effect) {
  const rec = effect?.flags?.[MODULE_ID]?.ongoing ?? effect?.getFlag?.(MODULE_ID, "ongoing");
  return isObj(rec) ? rec : null;
}

const valueOf = (record) => Number(record?.grants?.[0]?.value) || 0;

/**
 * The stacking value after one more save of `degree` ("failure" or "criticalFailure" raises it, anything else leaves it): the record's
 * current value plus the entry's step, capped at the entry's maximum. `changed` is false when nothing moved (a pass, or already at the cap).
 */
export function stackStep(record, degree, entry) {
  const current = valueOf(record);
  const stack = entry?.stack;
  if (!stack || !record?.grants?.length) return { value: current, changed: false };
  const step = degree === "criticalFailure" ? stack.onCriticalFailure : degree === "failure" ? stack.onFailure : 0;
  const value = Math.min(stack.max, current + step);
  return { value, changed: value !== current };
}

/**
 * The record's value after its decay steps at world time `now`: 1 less at each `decay.everySeconds` step that has come due (a long gap
 * takes several), never below 0; `ended` once it reaches 0. A record with no decay, or whose first step has not come, is unchanged.
 */
export function decayStep(record, now) {
  const current = valueOf(record);
  const decay = record?.decay;
  if (!decay || !(decay.everySeconds > 0) || typeof decay.nextAt !== "number") return { value: current, nextAt: decay?.nextAt ?? null, ended: false };
  if (now < decay.nextAt) return { value: current, nextAt: decay.nextAt, ended: false };
  const steps = Math.floor((now - decay.nextAt) / decay.everySeconds) + 1;
  const value = Math.max(0, current - steps);
  return { value, nextAt: decay.nextAt + steps * decay.everySeconds, ended: value === 0 };
}

/** The record after a reuse extends it by the entry's rounds: the expiry moves out (an unlimited record stays unlimited) and the rounds are counted. */
export function extendStep(record, entry) {
  const rounds = entry?.extend?.rounds;
  if (!rounds || !record) return record;
  return {
    ...record,
    expiresAt: typeof record.expiresAt === "number" ? record.expiresAt + rounds * ROUND_SECONDS : record.expiresAt,
    extendRounds: (record.extendRounds ?? 0) + rounds,
  };
}

/** Whether the record's repeat save is due at world time `now` (at or after `nextSaveAt`). */
export function saveDue(record, now) {
  return typeof record?.nextSaveAt === "number" && now >= record.nextSaveAt;
}

const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);

/**
 * The compulsion an ongoing record puts on combatant `combatantId` (Beckoning Call: spend every action moving closer to the source), in the shape
 * `compulsionOf` (sustained-effects.mjs) returns, or null. A record binds while it has not run out (`expiresAt`, world seconds, null = unlimited)
 * and its source is still in the fight. `withCompulsion` (combat-leaves-2.mjs) asks this after the sustained records.
 */
export function ongoingCompulsionOf(combat, combatantId, table = getOngoingTable(), now = globalThis.game?.time?.worldTime ?? 0) {
  const combatants = list(combat?.combatants);
  const me = combatants.find((c) => c?.id === combatantId);
  for (const effect of list(me?.actor?.itemTypes?.effect)) {
    const record = ongoingOf(effect);
    const entry = record && list(table).find((e) => e.key === record.key);
    // #2765: a record may carry its own compulsion (Luring Cry's row is not in this table)
    const compulsion = entry?.compulsion ?? record?.compulsion;
    if (!compulsion) continue;
    if (typeof record.expiresAt === "number" && now > record.expiresAt) continue;
    // #2765: False Foe binds the carrier to attack a chosen creature (`chosenId`): it lasts while that creature is in the fight, whether or not its
    // source is (no sustain); every other compulsion follows its source
    if (compulsion.kind === "attackTarget") {
      const chosen = combatants.find((c) => c?.id === record.chosenId);
      if (!chosen || chosen.isDefeated) continue;
      return { sourceCombatantId: record.sourceCombatantId, targetCombatantId: chosen.id, abilitySlug: String(record.key).split("|")[1], abilityName: record.sourceAbility, compulsion };
    }
    const source = combatants.find((c) => c?.id === record.sourceCombatantId);
    if (!source || source.isDefeated) continue;
    return { sourceCombatantId: source.id, abilitySlug: String(record.key).split("|")[1], abilityName: record.sourceAbility, compulsion };
  }
  return null;
}
