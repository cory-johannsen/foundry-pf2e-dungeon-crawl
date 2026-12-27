import { descriptionHash } from "./npc-prose-table.mjs";

/**
 * #3958: the reviewed table of battle-form spells (Animal Form, Insect Form, ... Primal Herd) the AI may cast on itself. `data/battle-form-spells.json` holds
 * one row per spell, pinned to the pack spell text by `descriptionHash` (a changed text drops only its own row). A row is for an AI-controlled CHARACTER-type
 * actor ONLY: pf2e's BattleFormRuleElement.validActorTypes is ["character"], so on an NPC the BattleForm does nothing (the NPC offer gate is the caller's).
 * A row carries the spell's effect uuids explicitly (the pack's description links them by name), and per form (a ChoiceSet choice, or the whole effect when it
 * has none) the facts the offer policy reads: speeds, whether the form has a land speed (`usable`, with a `reason` when not), and per cast-rank tier the size
 * and each Strike's attack modifier and damage. Those facts are computed from the pack effect rules by a script, never typed; the tests recompute them.
 * Loaded like the never-offered table: `loadBattleFormSpells` fills a module-level cache on `ready`; before that, or when the file cannot be read, the
 * table is empty. This leaf imports only npc-prose-table.mjs. Mirrors data/schema/battle-form-spells.schema.json.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
const SPELL_UUID_RE = /^Compendium\.pf2e\.spells-srd\.Item\.[A-Za-z0-9]{16}$/;
const EFFECT_UUID_RE = /^Compendium\.pf2e\.spell-effects\.Item\.[A-Za-z0-9]{16}$/;
const HASH_RE = /^[0-9a-f]{14}$/;
const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (s) => typeof s === "string" && s.trim().length > 0;
const isInt = (v) => Number.isInteger(v);
const orNull = (f) => (v) => v === null || f(v);
const arrayOf = (f) => (v) => Array.isArray(v) && v.every(f);

/** A field spec is a predicate and the message it fails with. */
const S = (test, msg) => ({ test, msg });
const STRIKE = {
  name: S(nonEmpty, "name required"), modifier: S(orNull(isInt), "modifier must be an integer or null"), dice: S(orNull(isInt), "dice must be an integer or null"),
  die: S(orNull((v) => /^d\d+$/.test(v)), "die must be dN or null"), bonus: S(orNull(isInt), "bonus must be an integer or null"),
  damageType: S(orNull(nonEmpty), "damageType must be a string or null"), traits: S(arrayOf(nonEmpty), "traits must be an array of strings"),
  averageDamage: S(orNull((v) => typeof v === "number" && Number.isFinite(v)), "averageDamage must be a number or null"),
};
const TIER = {
  from: S((v) => isInt(v) && v >= 1 && v <= 10, "from must be a rank 1-10"), size: S(orNull((v) => SIZES.includes(v)), `size must be one of ${SIZES.join(", ")} or null`),
  armorClass: S(orNull((v) => nonEmpty(v) || typeof v === "number"), "armorClass must be a formula, a number or null"), tempHP: S(orNull(isInt), "tempHP must be an integer or null"),
  strikes: S(Array.isArray, "strikes must be an array"), bestStrike: S(orNull(nonEmpty), "bestStrike must be a strike name or null"),
};
const EXTRA = {
  selector: S((v) => nonEmpty(v) || arrayOf(nonEmpty)(v), "selector required"), dice: S(orNull((v) => isInt(v) || nonEmpty(v)), "dice must be an integer, a formula or null"),
  die: S(orNull((v) => /^d\d+$/.test(v)), "die must be dN or null"), damageType: S(orNull(nonEmpty), "damageType must be a string or null"),
  category: S(orNull(nonEmpty), "category must be a string or null"), conditional: S((v) => typeof v === "boolean", "conditional must be a boolean"),
};
const FORM = {
  value: S(orNull(nonEmpty), "value must be a string or null"), rollOption: S(orNull(nonEmpty), "rollOption must be a string or null"),
  speeds: S((v) => isObj(v) && Object.values(v).every((n) => Number.isFinite(n)), "speeds must map a speed to a number"),
  landSpeed: S((v) => typeof v === "boolean", "landSpeed must be a boolean"), hasHands: S((v) => typeof v === "boolean", "hasHands must be a boolean"),
  canCast: S((v) => typeof v === "boolean", "canCast must be a boolean"), usable: S((v) => typeof v === "boolean", "usable must be a boolean"),
  reason: S(nonEmpty, "reason must be a string"), tiers: S(Array.isArray, "tiers must be an array"), extraDamage: S(Array.isArray, "extraDamage must be an array"),
};
const FORM_REQUIRED = Object.keys(FORM).filter((k) => k !== "reason");

/** Problems of `o` against a field spec: unknown fields, missing required ones, failed predicates. */
function shape(o, spec, required, where, p) {
  if (!isObj(o)) { p.push(`${where}: must be an object`); return false; }
  for (const k of Object.keys(o)) if (!(k in spec)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
  for (const k of required) if (!(k in o)) p.push(`${where}: ${k} required`);
  for (const [k, v] of Object.entries(o)) if (k in spec && !spec[k].test(v)) p.push(`${where}: ${spec[k].msg}`);
  return true;
}

const slugOf = (name) => String(name).toLowerCase().replace(/ /g, "-");

function formProblems(f, cs, where, p) {
  if (!shape(f, FORM, FORM_REQUIRED, where, p)) return;
  if (cs) {
    if (f.value === null) p.push(`${where}: a ChoiceSet form needs a value`);
    else if (f.rollOption !== `${cs.rollOption}:${f.value}`) p.push(`${where}: rollOption must be <ChoiceSet rollOption>:<value>`);
  } else if (f.value !== null || f.rollOption !== null) p.push(`${where}: a form with no ChoiceSet has a null value and rollOption`);
  if (f.usable === false && !nonEmpty(f.reason)) p.push(`${where}: an unusable form needs a reason`);
  if (f.usable === true && "reason" in f) p.push(`${where}: a usable form has no reason`);
  if (f.usable === true && f.landSpeed === false) p.push(`${where}: a form with no land speed is not usable`);
  if (!Array.isArray(f.tiers) || !f.tiers.length) p.push(`${where}: tiers must be a non-empty array`);
  else f.tiers.forEach((t, i) => {
    if (!shape(t, TIER, Object.keys(TIER), `${where}.tiers[${i}]`, p)) return;
    if (Array.isArray(t.strikes)) t.strikes.forEach((s, j) => shape(s, STRIKE, Object.keys(STRIKE), `${where}.tiers[${i}].strikes[${j}]`, p));
  });
  if (Array.isArray(f.extraDamage)) f.extraDamage.forEach((x, i) => shape(x, EXTRA, Object.keys(EXTRA), `${where}.extraDamage[${i}]`, p));
}

const EFFECT = {
  uuid: S((v) => EFFECT_UUID_RE.test(String(v)), "effect uuid must be a Compendium.pf2e.spell-effects item link by id"), name: S(nonEmpty, "name required"),
  choiceSet: S(orNull((v) => isObj(v) && Object.keys(v).every((k) => ["flag", "rollOption", "prompt"].includes(k)) && nonEmpty(v.rollOption) && (v.flag === null || nonEmpty(v.flag)) && (v.prompt === null || nonEmpty(v.prompt))), "choiceSet must be { flag, rollOption, prompt } or null"),
  forms: S(Array.isArray, "forms must be an array"),
};
const ROW = {
  key: S(nonEmpty, "key required"), name: S(nonEmpty, "name required"), spellUuid: S((v) => SPELL_UUID_RE.test(String(v)), "spellUuid must be a Compendium.pf2e.spells-srd spell link by id"),
  descriptionHash: S((v) => HASH_RE.test(String(v)), "descriptionHash must be 14 hex digits"), rank: S((v) => isInt(v) && v >= 1 && v <= 10, "rank must be 1-10"),
  actions: S((v) => isInt(v) && v >= 1 && v <= 3, "actions must be 1-3"), duration: S(nonEmpty, "duration required"), effects: S((v) => Array.isArray(v) && v.length > 0, "effects must be a non-empty array"),
  reviewer: S(nonEmpty, "reviewer required"), fixture: S((v) => isObj(v) && Object.keys(v).every((k) => ["name", "descriptionHash"].includes(k)) && nonEmpty(v.name) && HASH_RE.test(String(v.descriptionHash)), "fixture must be { name, descriptionHash }"),
  note: S(nonEmpty, "note must be a string"),
};

/** The problems with one row (empty when valid). */
function rowProblems(e) {
  const p = [];
  if (!shape(e, ROW, Object.keys(ROW).filter((k) => k !== "note"), "row", p)) return ["entry must be an object"];
  if (nonEmpty(e.name) && e.key !== `battle-form|${slugOf(e.name)}`) p.push("key must be battle-form|<slug of the name>");
  if (Array.isArray(e.effects)) e.effects.forEach((x, i) => {
    const where = `effects[${i}]`;
    if (!shape(x, EFFECT, Object.keys(EFFECT), where, p)) return;
    if (!Array.isArray(x.forms) || !x.forms.length) p.push(`${where}: forms must be a non-empty array`);
    else {
      if (x.choiceSet === null && x.forms.length !== 1) p.push(`${where}: an effect with no ChoiceSet has exactly one form`);
      x.forms.forEach((f, j) => formProblems(f, x.choiceSet, `${where}.forms[${j}]`, p));
    }
  });
  return p.map((m) => m.replace(/^row: /, ""));
}

/** The problems with the whole table (empty when valid), each prefixed with its row. Mirrors data/schema/battle-form-spells.schema.json. */
export function validateBattleFormTable(raw) {
  if (!isObj(raw) || !Array.isArray(raw.entries)) return ["table must be an object with an entries array"];
  const p = [];
  if (raw.version !== 1) p.push("version must be 1");
  const keys = new Set();
  raw.entries.forEach((e, i) => {
    p.push(...rowProblems(e).map((m) => `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}: ${m}`));
    if (!isObj(e)) return;
    if (keys.has(e.key)) p.push(`entries[${i}] (${e.name}): duplicate key`);
    keys.add(e.key);
  });
  return p;
}

let TABLE_CACHE = null;

async function fetchShipped() {
  const res = await fetch(`modules/${MODULE_ID}/data/battle-form-spells.json`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** The validated shipped rows. A bad row is logged and dropped, the rest load; never rejects (a failure logs, yields [] and is not cached). `fetchJson` is the test seam. */
export async function loadBattleFormSpells(fetchJson = fetchShipped, { log = (m) => console.error(m), fresh = false } = {}) {
  if (TABLE_CACHE && !fresh) return TABLE_CACHE;
  try {
    const raw = await fetchJson();
    if (!isObj(raw) || !Array.isArray(raw.entries)) throw new Error("table must be an object with an entries array");
    const keys = new Set();
    const rows = [];
    for (const e of raw.entries) {
      const bad = rowProblems(e);
      if (!bad.length && keys.has(e.key)) bad.push("duplicate key");
      if (bad.length) { log(`${MODULE_ID} | #3958: skipping battle-form row ${isObj(e) && e.name ? e.name : "(unnamed)"}: ${bad.join("; ")}`); continue; }
      keys.add(e.key);
      rows.push(e);
    }
    TABLE_CACHE = rows;
    return rows;
  } catch (err) {
    log(`${MODULE_ID} | #3958: battle-form table unavailable: ${err?.message ?? err}`);
    return [];
  }
}

/** The loaded table, or [] before `loadBattleFormSpells` has resolved. */
export const getBattleFormSpells = () => TABLE_CACHE ?? [];

/** Test seam: replaces (or clears, with null) the cached table. */
export function setBattleFormSpells(rows) {
  TABLE_CACHE = rows;
}

/** The row for `spell`: its name AND the hash of its current description text (a changed text has no row), or null. */
export function findBattleFormRow(spell, hashOf = descriptionHash) {
  const table = TABLE_CACHE;
  if (!table?.length || !spell || typeof spell !== "object") return null;
  const named = table.filter((r) => r.name === spell.name);
  if (!named.length) return null;
  const hash = hashOf(spell.system?.description?.value);
  return named.find((r) => r.descriptionHash === hash) ?? null;
}
