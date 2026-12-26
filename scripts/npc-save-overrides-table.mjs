/**
 * #1613: the reviewed JSON table of NPC save-ability outcomes (data/npc-save-overrides.json). Each entry pins one
 * ability text by `descriptionHash` and supplies only the outcome fields of the descriptor (`degrees`, `shape`,
 * `targetFilter`, `immuneSeconds`, `rechargeFormula`), exactly like an entry of the in-file table in
 * npc-ability-overrides.mjs; the save, DC, traits, action cost and frequency still come from the item's own enrichers,
 * so one entry serves every creature that carries the same text. Any change to the text disables its entry.
 *
 * Pure apart from the shipped-table fetch. The hash is taken from the plain text the parser already renders, so this
 * file imports only the leaf `text-hash.mjs` and the condition list (read lazily: npc-ability-parse imports the
 * override matcher, which imports this file).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { KNOWN_CONDITION_SLUGS } from "./npc-ability-parse.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v) => typeof v === "string" && v.length > 0;
const DEGREE_KEYS = ["criticalSuccess", "success", "failure", "criticalFailure"];
const SAVES = ["fortitude", "reflex", "will"];
const DESCRIPTOR_KEYS = ["degrees", "shape", "targetFilter", "immuneSeconds", "rechargeFormula", "requires", "lineOfSightOnly", "basicPassFail"];
const FILTER_KEYS = ["excludeTraits", "excludeNames", "livingOnly", "requiresSight"];
const AREA_TYPES = ["burst", "cone", "emanation", "line"];
const HASH_RE = /^[0-9a-f]{14}$/;
const secondsOk = (v) => v === null || (Number.isInteger(v) && v > 0);

const COND_KEYS = ["slug", "value", "durationSeconds", "requiresTrait", "excludesTrait"];
/** A condition's duration: null, whole seconds, the executor's `untilNextTurn`, #2447's `targetNextTurnStart` (until
 * the target's next turn begins), or #2390's `while:<slug>` (the condition lasts as long as another one the same degree
 * applies; #933's tracked expiry). */
const rolledOk = (v) => isObj(v) && Object.keys(v).length === 2 && typeof v.dice === "string" && /^\d+d\d+$/.test(v.dice) && v.unit === "rounds";
const durationOk = (v, extra = false) => secondsOk(v) || rolledOk(v) || // #2448: { dice: "1d4", unit: "rounds" }, rolled once per affected creature (resolveBlockDurations)
   v === "untilNextTurn" || v === "targetNextTurnStart" || (extra && v === "actorNextTurnStart") || // #3685: "until the start of your next turn", the source's own turn (Enfeeble's success; applyNpcAbilityDegree records it): accepted ONLY for data/spell-degree-rows.json (extra), still refused in the NPC tables (#2447 pins that)
    (typeof v === "string" && v.startsWith("while:") && KNOWN_CONDITION_SLUGS.includes(v.slice(6)));

function conditionProblems(c, where, extra = false) {
  const p = [];
  if (!isObj(c) || !KNOWN_CONDITION_SLUGS.includes(c.slug)) return [`${where}: unknown condition slug`];
  if (!(c.value === null || (Number.isInteger(c.value) && c.value > 0))) p.push(`${where}: value must be null or a positive integer`);
  if (!durationOk(c.durationSeconds, extra)) p.push(`${where}: duration must be null, a positive whole number of seconds, untilNextTurn, targetNextTurnStart or while:<condition>, or a rolled { dice, unit: "rounds" } duration`);
  for (const k of ["requiresTrait", "excludesTrait"]) if (c[k] !== undefined && !nonEmpty(c[k])) p.push(`${where}.${k} must be a non-empty string`);
  if (c.requiresTrait !== undefined && c.excludesTrait !== undefined) p.push(`${where}: requiresTrait and excludesTrait cannot both be set`);
  for (const k of Object.keys(c)) if (!COND_KEYS.includes(k)) p.push(`${where}: unknown condition field ${k}`);
  return p;
}

/** #2390: `after` = { slug, conditions }: applied once the degree's own timed `slug` condition ends (Fascinating
 * Display's "once the fascination ends, Sickened 1"). The follow-ups are untimed and ungated. */
function afterProblems(a, d, where) {
  if (a === undefined) return [];
  const w = `${where}.after`;
  if (!isObj(a)) return [`${w} must be an object`];
  const p = [];
  if (!KNOWN_CONDITION_SLUGS.includes(a.slug)) p.push(`${w}.slug must be a known condition`);
  else if (!(Array.isArray(d.conditions) && d.conditions.some((c) => isObj(c) && c.slug === a.slug && Number.isInteger(c.durationSeconds)))) p.push(`${w}: the degree must apply ${a.slug} for a fixed number of seconds`);
  if (!Array.isArray(a.conditions) || !a.conditions.length) p.push(`${w}.conditions must be a non-empty array`);
  else a.conditions.forEach((c, i) => {
    const bad = conditionProblems(c, `${w}.conditions[${i}]`);
    p.push(...bad);
    if (!bad.length && (c.durationSeconds !== null || c.requiresTrait !== undefined || c.excludesTrait !== undefined)) p.push(`${w}.conditions[${i}]: a follow-up has no duration and no trait gate`);
  });
  for (const k of Object.keys(a)) if (!["slug", "conditions"].includes(k)) p.push(`${w}: unknown field ${k}`);
  return p;
}

const EFFECT_ITEM_RE = /^Compendium\.pf2e\.[a-z0-9-]+\.Item\.[A-Za-z0-9]{16}$/;

export function degreeRowProblems(d, where) { // #3685: also the degree validator of data/spell-degree-rows.json (scripts/spell-degree-cast.mjs reuses it), with the actorNextTurnStart duration allowed
  return degreeProblems(d, where, true);
}

function degreeProblems(d, where, extra = false) {
  const p = [];
  if (!isObj(d)) return [`${where} must be an object`];
  if (typeof d.none !== "boolean") p.push(`${where}.none must be a boolean`);
  if (!Array.isArray(d.conditions)) p.push(`${where}.conditions must be an array`);
  else d.conditions.forEach((c, i) => p.push(...conditionProblems(c, `${where}.conditions[${i}]`, extra)));
  p.push(...afterProblems(d.after, d, where));
  if (!Array.isArray(d.penalties)) p.push(`${where}.penalties must be an array`);
  else {
    d.penalties.forEach((x, i) => {
      const ok = isObj(x) && ["status", "circumstance", "item", "untyped"].includes(x.type) && Number.isInteger(x.value) && x.value !== 0
        && Array.isArray(x.selectors) && x.selectors.length > 0 && x.selectors.every(nonEmpty) && secondsOk(x.durationSeconds);
      if (!ok) p.push(`${where}.penalties[${i}]: needs type, a non-zero integer value, selectors and a duration`);
    });
  }
  if (!(d.immuneSeconds === null || (Number.isInteger(d.immuneSeconds) && d.immuneSeconds > 0))) p.push(`${where}.immuneSeconds must be null or a positive integer`);
  if (d.gmNote !== undefined && !nonEmpty(d.gmNote)) p.push(`${where}.gmNote must be a non-empty string`);
  if (d.effectItem !== undefined) {
    // #2449: a pack effect granted on this degree; it lives while the first condition does, so it needs one
    if (typeof d.effectItem !== "string" || !EFFECT_ITEM_RE.test(d.effectItem)) p.push(`${where}.effectItem must be a compendium Item UUID like Compendium.pf2e.<pack>.Item.<16-character id>`);
    else if (d.none === true || !Array.isArray(d.conditions) || d.conditions.length === 0) p.push(`${where}.effectItem needs a degree with at least one condition to link to`);
  }
  // #2764: the one outcome effect the JSON table carries is #1103's exposure (the reviewed affliction table defines the affliction); a
  // degree that exposes is never `none`. Every other outcome kind stays in the in-file table (npc-ability-overrides.mjs).
  if (d.effects !== undefined) {
    if (!Array.isArray(d.effects) || !d.effects.length) p.push(`${where}.effects must be a non-empty array`);
    else {
      if (d.none === true) p.push(`${where}.effects needs a degree that is not none`);
      d.effects.forEach((e, i) => {
        const ok = isObj(e) && e.kind === "expose" && /^[a-z0-9][a-z0-9-]*$/.test(String(e.affliction)) && e.source === "table" && e.saveOnExposure === true && Object.keys(e).length === 4;
        if (!ok) p.push(`${where}.effects[${i}] must be { kind: "expose", affliction: <affliction slug>, source: "table", saveOnExposure: true }`);
      });
    }
  }
  for (const k of Object.keys(d)) if (!["none", "conditions", "penalties", "immuneSeconds", "gmNote", "after", "effectItem", "effects"].includes(k)) p.push(`${where}: unknown degree field ${k}`);
  return p;
}

function descriptorProblems(desc) {
  const p = [];
  if (!isObj(desc)) return ["descriptor must be an object"];
  for (const k of Object.keys(desc)) if (!DESCRIPTOR_KEYS.includes(k)) p.push(`unknown descriptor field ${k}`);
  if (!isObj(desc.degrees)) return [...p, "descriptor.degrees must be an object"];
  for (const k of Object.keys(desc.degrees)) if (!DEGREE_KEYS.includes(k)) p.push(`unknown degree ${k}`);
  for (const k of DEGREE_KEYS) {
    if (!(k in desc.degrees)) p.push(`missing degree ${k}`);
    else p.push(...degreeProblems(desc.degrees[k], `degree ${k}`));
  }
  if (desc.shape !== undefined) {
    const s = desc.shape;
    const ok = isObj(s) && AREA_TYPES.includes(s.areaType) && Number.isInteger(s.distanceFeet) && s.distanceFeet > 0 && (s.rangeFeet === undefined || (Number.isInteger(s.rangeFeet) && s.rangeFeet > 0));
    if (!ok) p.push("shape must be { areaType, distanceFeet, rangeFeet? }");
  }
  if (desc.targetFilter !== undefined) {
    const f = desc.targetFilter;
    const ok = isObj(f) && Object.keys(f).every((k) => FILTER_KEYS.includes(k)) && Array.isArray(f.excludeTraits) && f.excludeTraits.every(nonEmpty)
      && Array.isArray(f.excludeNames) && f.excludeNames.every(nonEmpty) && typeof f.livingOnly === "boolean"
      && (f.requiresSight === undefined || f.requiresSight === true); // #2885: a visual ability needs a target that can see (npcAbilityExcludesTarget reads it)
    if (!ok) p.push(`targetFilter must be exactly { excludeTraits, excludeNames, livingOnly } (the forms the module can test)`);
  }
  // #2874: a Requirements block the module checks for real (the actor's roll options), like the aura-linked `requires`.
  if (desc.requires !== undefined) {
    const r = desc.requires;
    if (!(isObj(r) && r.kind === "rollOption" && nonEmpty(r.option) && Object.keys(r).length === 2)) p.push('requires must be { kind: "rollOption", option }');
  }
  // #2885: a single-target ability whose text states no range reaches any creature in line of sight (an owner ruling); never with a shape.
  if (desc.lineOfSightOnly !== undefined && desc.lineOfSightOnly !== true) p.push("lineOfSightOnly must be true when present");
  if (desc.lineOfSightOnly === true && desc.shape !== undefined) p.push("lineOfSightOnly cannot be combined with shape");
  // #2764: a basic save whose text lists no damage, read as pass or fail (the owner-accepted design point 1); never with damage in the text.
  if (desc.basicPassFail !== undefined && desc.basicPassFail !== true) p.push("basicPassFail must be true when present");
  if (desc.immuneSeconds !== undefined && !(Number.isInteger(desc.immuneSeconds) && desc.immuneSeconds > 0)) p.push("immuneSeconds must be a positive integer");
  if (desc.rechargeFormula !== undefined && !/^\d+d\d+$/.test(String(desc.rechargeFormula))) p.push("rechargeFormula must look like 1d4");
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (!nonEmpty(e.key)) p.push("key required");
  if (!nonEmpty(e.name)) p.push("name required");
  if (!SAVES.includes(e.save)) p.push(`save must be one of ${SAVES.join("/")}`);
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!nonEmpty(e.reviewer)) p.push("reviewer required");
  if (!nonEmpty(e.approvedBy)) p.push("approvedBy required (the owner's approval comment)");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  p.push(...descriptorProblems(e.descriptor));
  return p;
}

/** Validates the table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem and the rest
 * load. Mirrors data/schema/npc-save-overrides.schema.json (Ajv is not available in the browser). */
export function validateSaveOverridesTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.save}|${e.descriptionHash}`;
    if (seen.has(pin)) return problems.push(`${where}: duplicate name, save and descriptionHash`);
    seen.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = [];
let LOADED = false;

/** The validated shipped table. Never rejects: a failure logs and leaves the table empty (every ability falls back
 * to the grammar); a failed load is retried on the next call. */
export async function loadSaveOverridesTable() {
  if (LOADED) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-save-overrides.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateSaveOverridesTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1613: skipping save-override ${problem}`);
    TABLE_CACHE = entries;
    LOADED = true;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1613: save override table unavailable:`, err?.message ?? err);
    return TABLE_CACHE;
  }
}

/** The loaded table, or [] before `loadSaveOverridesTable` has resolved. */
export function getSaveOverridesTable() {
  return TABLE_CACHE;
}

/** Test seam: replaces the table (null clears it). */
export function setSaveOverridesTable(entries) {
  TABLE_CACHE = Array.isArray(entries) ? entries : [];
  LOADED = Array.isArray(entries) && entries.length > 0;
}

/** The reviewed descriptor for `item`: a fresh clone when an entry matches the item's name, the save type and the
 * hash of its plain text (`plainText` is the item's description rendered as plain text); else null. */
export function saveOverrideFor(item, plainText, saveType, table = TABLE_CACHE) {
  const name = item?.name;
  if (!name || !Array.isArray(table) || !table.length) return null;
  const candidates = table.filter((e) => e.name === name && e.save === saveType);
  if (!candidates.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  const entry = candidates.find((e) => e.descriptionHash === hash);
  return entry ? structuredClone(entry.descriptor) : null;
}
