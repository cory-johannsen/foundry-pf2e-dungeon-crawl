/**
 * #1688: the reviewed table of "history" abilities (Paracountess's Parry, Rime
 * Shield, Soulfire Inhalation, Feed on Blood, Feast on Illness, Keep Up With
 * Me!, Rampant Growth, Consume Thoughts, Drain Dreams): abilities whose
 * Requirements name something that happened earlier (the last action, a held
 * creature taking damage). data/npc-event-history-abilities.json carries each
 * entry's predicates (the closed set in creature-events.mjs), effect and rider
 * explicitly, pinned to its item text by `descriptionHash`; a changed text
 * disables only that entry. Shaped like npc-swallow.mjs. Pure apart from the
 * table load.
 */
import { descriptionHash, LINKED_EFFECT_UUID_RE } from "./npc-prose-table.mjs";
import { predicateProblems } from "./creature-events.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Items deliberately never offered, with why. Wicked Bite stays with #1701. */
export const LEFT_OUT = Object.freeze([
  { name: "My Turn!", reason: "its effect applies only if the creature performs an activity similar to an earlier one, and similarity to an earlier activity cannot be evaluated" },
  { name: "Heart Break", reason: "it needs Hold the Heart active with its bloodstone and a recharge on Hold the Heart, which the module does not model" },
  { name: "Painted Replica", reason: "it needs a creature to have died while engulfed, and the module has no engulf model" },
  { name: "Revealing Hypothesis", reason: "its precision damage rider applies to a single marked creature until another is targeted, which the module does not track" },
  { name: "Parasitic Rejuvenation", reason: "it needs damage from wraithvine venom specifically; the log records that a held creature lost HP, not the source, and reading any damage would be a house simplification" },
  { name: "Eye Pluck", reason: "a critical failure's sight penalty lasts until full HP or a healing spell and blinds when every eye is damaged; the module has no per-eye state" },
  { name: "Tooth Tug", reason: "losing a tooth adds a flat check to Cast a Spell the module cannot enforce on the creature's casts, plus a Thievery-versus-Fortitude check" },
]);

/** #1587: reviewed texts the table cannot offer yet, keyed by name AND hash because the same name is also an offered text elsewhere. Never
 * offered; no entry may match them. Empty since #2799 shipped the Flea Swarm's Suck Blood (its Swarming Bites executor is scripts/swarming-bites.mjs). */
export const DEFERRED = Object.freeze([]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const HEAL_RE = /^(?:\d+|\d+d\d+(?:\+\d+)?)$/;
const SAVES = ["fortitude", "reflex", "will"];
const PERS = ["round", "minute", "hour", "day"];
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function conditionProblems(c, where) {
  const p = [];
  if (!isObj(c)) return [`${where}: condition must be an object`];
  noExtra(c, ["slug", "value", "minutes"], where, p);
  if (!isStr(c.slug)) p.push(`${where}: condition.slug required`);
  if (!posInt(c.value)) p.push(`${where}: condition.value must be a positive integer`);
  if (c.minutes !== undefined && !posInt(c.minutes)) p.push(`${where}: condition.minutes must be a positive integer`);
  return p;
}

function outcomeProblems(o, where) {
  const p = [];
  if (!isObj(o)) return [`${where}: outcome must be an object`];
  noExtra(o, ["condition", "heal", "whenAlready"], where, p);
  if (o.condition !== undefined) p.push(...conditionProblems(o.condition, where));
  if (o.heal !== undefined && !HEAL_RE.test(String(o.heal))) p.push(`${where}: heal must be a number or dice formula`);
  if (o.heal !== undefined && o.condition === undefined) p.push(`${where}: heal needs a condition`);
  if (o.whenAlready !== undefined) {
    const w = o.whenAlready;
    if (!isObj(w) || !isStr(w.slug)) p.push(`${where}: whenAlready needs a slug`);
    else {
      noExtra(w, ["slug", "also", "increaseBy", "max", "noHeal"], `${where} whenAlready`, p);
      if (w.also !== undefined && !(isObj(w.also) && isStr(w.also.slug) && posInt(w.also.rounds))) p.push(`${where}: whenAlready.also needs slug and rounds`);
      if (w.increaseBy !== undefined && !posInt(w.increaseBy)) p.push(`${where}: whenAlready.increaseBy must be a positive integer`);
      if (w.max !== undefined && !posInt(w.max)) p.push(`${where}: whenAlready.max must be a positive integer`);
      if (w.noHeal !== undefined && w.noHeal !== true) p.push(`${where}: whenAlready.noHeal must be true`);
      if (w.also === undefined && w.increaseBy === undefined) p.push(`${where}: whenAlready needs also or increaseBy`);
    }
  }
  return p;
}

function riderProblems(r) {
  const p = [];
  if (!isObj(r)) return ["rider must be an object"];
  switch (r.kind) {
    case "condition":
      noExtra(r, ["kind", "slug", "value", "endsOnHealing", "targets"], "rider condition", p);
      if (r.targets !== undefined && r.targets !== "damaged") p.push('rider condition: targets must be "damaged" (every creature the last action damaged)'); // #2799
      if (!isStr(r.slug)) p.push("rider condition: slug required");
      if (!posInt(r.value)) p.push("rider condition: value must be a positive integer");
      if (r.endsOnHealing !== undefined && r.endsOnHealing !== true) p.push("rider condition: endsOnHealing must be true");
      return p;
    case "allyEffect":
      noExtra(r, ["kind", "rangeFeet", "excludeTraits"], "rider allyEffect", p);
      if (!posInt(r.rangeFeet)) p.push("rider allyEffect: rangeFeet must be a positive integer");
      if (!Array.isArray(r.excludeTraits) || !r.excludeTraits.length || !r.excludeTraits.every(isStr)) p.push("rider allyEffect: excludeTraits must be a non-empty list of strings");
      return p;
    case "lastStrikeTargetEffect": // #3609: the effect goes to the opponent the last Strike hit (Create Opening)
      noExtra(r, ["kind"], "rider lastStrikeTargetEffect", p);
      return p;
    case "healConditions":
      noExtra(r, ["kind", "remove", "reduce"], "rider healConditions", p);
      if (!Array.isArray(r.remove) || !r.remove.length || !r.remove.every(isStr)) p.push("rider healConditions: remove must be a non-empty list of strings");
      if (r.reduce !== undefined && !(isObj(r.reduce) && isStr(r.reduce.slug) && posInt(r.reduce.by))) p.push("rider healConditions: reduce needs slug and by");
      return p;
    case "saveOutcomes": {
      noExtra(r, ["kind", "save", "dc", "immunityMinutes", "outcomes"], "rider saveOutcomes", p);
      if (!SAVES.includes(r.save)) p.push(`rider saveOutcomes: save must be one of ${SAVES.join("/")}`);
      if (!posInt(r.dc)) p.push("rider saveOutcomes: dc must be a positive integer");
      if (r.immunityMinutes !== undefined && !posInt(r.immunityMinutes)) p.push("rider saveOutcomes: immunityMinutes must be a positive integer");
      if (!isObj(r.outcomes)) return [...p, "rider saveOutcomes: outcomes required"];
      for (const k of ["success", "failure", "criticalFailure"]) if (!(k in r.outcomes)) p.push(`rider saveOutcomes: outcomes.${k} required`);
      for (const [k, o] of Object.entries(r.outcomes)) {
        if (!DEGREES.includes(k)) p.push(`rider saveOutcomes: unknown outcome ${JSON.stringify(k)}`);
        else p.push(...outcomeProblems(o, `outcome ${k}`));
      }
      return p;
    }
    case "tumbleThenEffect": // #3610: the creature Tumbles Through the target; on a success the module-built effect lands on it
      noExtra(r, ["kind"], "rider tumbleThenEffect", p);
      return p;
    default:
      return [`rider kind ${JSON.stringify(r.kind)} is not one of condition/allyEffect/lastStrikeTargetEffect/healConditions/saveOutcomes/tumbleThenEffect`];
  }
}

function healProblems(h) {
  const p = [];
  if (!isObj(h)) return ["heal must be an object"];
  if ("formula" in h) {
    noExtra(h, ["formula"], "heal", p);
    if (!HEAL_RE.test(String(h.formula))) p.push("heal.formula must be a number or dice formula");
  } else if ("perDamaged" in h) {
    noExtra(h, ["perDamaged", "excessAsTempHp", "tempHpMinutes"], "heal", p);
    if (!posInt(h.perDamaged)) p.push("heal.perDamaged must be a positive integer");
    // #2799: the temporary-HP fields come together (Soulfire Inhalation) or not at all (the Flea Swarm's Suck Blood has none).
    if (h.excessAsTempHp !== undefined || h.tempHpMinutes !== undefined) {
      if (h.excessAsTempHp !== true) p.push("heal.excessAsTempHp must be true");
      if (!posInt(h.tempHpMinutes)) p.push("heal.tempHpMinutes must be a positive integer");
    }
  } else p.push("heal needs a formula or perDamaged");
  return p;
}

/** #1587: the only damage step is the last Strike's own damage at its minimum (Feed). */
function damageProblems(d) {
  const p = [];
  if (!isObj(d)) return ["damage must be an object"];
  noExtra(d, ["kind"], "damage", p);
  if (d.kind !== "minimumOfStrike") p.push('damage.kind must be "minimumOfStrike"');
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "requirements", "effect", "tempHp", "heal", "rider", "damage", "frequency", "reviewer", "fixture"], "entry", p);
  if (!/^event-history\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be event-history|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be an integer 0-3 (0 is a free action)");
  if (!Array.isArray(e.requirements) || !e.requirements.length) p.push("requirements must be a non-empty list of predicates");
  else e.requirements.forEach((r, i) => p.push(...predicateProblems(r).map((m) => `requirements[${i}]: ${m}`)));
  if (e.effect !== undefined && !(isObj(e.effect) && typeof e.effect.uuid === "string" && LINKED_EFFECT_UUID_RE.test(e.effect.uuid) && Object.keys(e.effect).every((k) => k === "uuid" || (k === "until" && e.effect.until === "endOfTurn")))) p.push("effect must be { uuid } of a bestiary-effects item, optionally with until: \"endOfTurn\" (#2833)");
  if (e.tempHp !== undefined && !posInt(e.tempHp)) p.push("tempHp must be a positive integer");
  if (e.heal !== undefined) p.push(...healProblems(e.heal));
  if (e.damage !== undefined) p.push(...damageProblems(e.damage));
  if (e.rider !== undefined) p.push(...riderProblems(e.rider));
  if (e.frequency !== undefined && !(isObj(e.frequency) && posInt(e.frequency.max) && PERS.includes(e.frequency.per))) p.push(`frequency must be { max, per: ${PERS.join("/")} }`);
  if (!isStr(e.reviewer)) p.push("reviewer required");
  if (e.effect === undefined && e.tempHp === undefined && e.heal === undefined && e.rider === undefined && e.damage === undefined) p.push("entry must have an effect, tempHp, heal, rider or damage");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate
 * entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateEventTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no
 * entries (no event-history ability is offered); failures are not cached. */
export async function loadEventTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-event-history-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateEventTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1688: skipping event-history table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1688: event-history table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadEventTable` has resolved. */
export function getEventTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setEventTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function matchEventEntry(entries, item) {
  if (!item || !Array.isArray(entries) || !entries.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return entries.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}
