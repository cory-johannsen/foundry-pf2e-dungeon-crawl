/**
 * #1687: "a nearby creature is in some state" NPC abilities (Feed on Despair,
 * Consume Essence, Drink Emotions, Blood in the Water, Turkek's Siphon Blood).
 * The pure plumbing: the `creatureNear` predicate's filters, the radius (a
 * fixed `within`, or the actor's own `Aura` rule by slug), the nearest-target
 * choice, and the reviewed table (data/npc-nearby-creature-abilities.json)
 * pinned per item by `descriptionHash`, shaped like npc-event-history.mjs.
 * Pure apart from the table load. `underFearEffect` lives in
 * dungeon-combat.mjs and is passed in by the caller (no import cycle).
 */
import { descriptionHash, LINKED_EFFECT_UUID_RE } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The reserved `states` slug that asks the caller's `underFearEffect`. */
export const FEAR_EFFECT_STATE = "fear-effect";

/** Items deliberately never offered, with why. Feed on Sorrow (#2033) is built, so it is not here. */
export const LEFT_OUT = Object.freeze([
  { name: "Consume Confusion", reason: "it extends another creature's Confused duration, which the module cannot adjust on a condition it does not own" },
  { name: "Feed on Magic", reason: "a spell-cast interception on the target, and 'a creature who can cast spells' has no definition in the module" },
  { name: "Obvious Flattery", reason: "its requirement (an ally succeeded at a Strike against an opponent within the last round, a 6-second window) reads another creature's event log, which no predicate in creature-events.mjs does; and its linked effect gives +1 circumstance to every saving throw for its duration with no remove-after-roll rule, so it would over-grant versus 'the next saving throw'" },
  { name: "Siphon Blood (Junth Rundel)", reason: "it needs a blood siphon attached to a target, an item state the module lacks" },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;

const slugOf = (i) => i?.slug ?? i?.system?.slug;
const asList = (c) => (Array.isArray(c) ? c : c ? Array.from(c) : []);

function conditionsOf(actor) {
  const list = actor?.itemTypes?.condition ?? actor?.conditions;
  return asList(list?.contents ?? list);
}
function effectsOf(actor) {
  const list = actor?.itemTypes?.effect;
  return asList(list?.contents ?? list);
}
function traitsOf(actor) {
  const t = actor?.traits;
  return t instanceof Set ? t : new Set(actor?.system?.traits?.value ?? (Array.isArray(t) ? t : []));
}

/** Whether `actor` carries a persistent-damage condition of `type`. */
function hasPersistent(actor, type) {
  return conditionsOf(actor).some((c) => slugOf(c) === "persistent-damage" && c?.system?.persistent?.damageType === type);
}

/** For `traitOrName`: "trait" (the actor has it, wins), "name" (the creature's name includes it), or null. */
export function traitOrNameMatchedBy(filter, actor, name) {
  const t = filter?.traitOrName;
  if (!t) return null;
  if (isStr(t.trait) && traitsOf(actor).has(t.trait)) return "trait";
  if (isStr(t.name) && String(name ?? "").toLowerCase().includes(t.name.toLowerCase())) return "name";
  return null;
}

/**
 * One filter (exactly one key) against `actor`. `ctx.underFearEffect(actor)`
 * answers the reserved `fear-effect` state; `ctx.name` is the creature's name
 * for `traitOrName`. An empty or unknown filter never matches.
 */
export function matchesCreatureFilter(filter, actor, ctx = {}) {
  if (!isObj(filter) || !actor) return false;
  if (Array.isArray(filter.states)) {
    const held = new Set(conditionsOf(actor).map(slugOf));
    return filter.states.some((s) => (s === FEAR_EFFECT_STATE ? ctx.underFearEffect?.(actor) === true : held.has(s)));
  }
  if (filter.emotionEffect === true) return effectsOf(actor).some((e) => (e?.system?.traits?.value ?? []).includes("emotion"));
  if (isStr(filter.persistentDamage)) return hasPersistent(actor, filter.persistentDamage);
  if (filter.traitOrName) return traitOrNameMatchedBy(filter, actor, ctx.name) !== null;
  return false;
}

/** The radius of `actor`'s own `Aura` rule with `auraSlug` (from its items' `system.rules`), or null. */
export function auraRadiusFeet(actor, auraSlug) {
  const items = actor?.items?.contents ?? (Array.isArray(actor?.items) ? actor.items : asList(actor?.items));
  for (const item of items) {
    for (const rule of item?.system?.rules ?? []) {
      if (rule?.key === "Aura" && rule.slug === auraSlug && Number.isFinite(rule.radius)) return rule.radius;
    }
  }
  return null;
}

/**
 * The creatures a `creatureNear` predicate matches: `creatures` are
 * `{ id, actor, name, distanceFeet, isEnemy, hp }`, `self` is `{ id, actor }`.
 * Applies `relation`, the radius (`within`, or the actor's `auraSlug` Aura
 * radius; a missing rule fails closed to `[]`) and the filter; never the
 * actor itself. Each hit is the creature plus `matchedBy`.
 */
export function nearbyCreaturesFor(predicate, self, creatures, ctx = {}) {
  if (predicate?.type !== "creatureNear") return [];
  const radius = predicate.auraSlug !== undefined ? auraRadiusFeet(self?.actor, predicate.auraSlug) : predicate.within;
  if (!Number.isFinite(radius)) return [];
  const hits = [];
  for (const c of creatures ?? []) {
    if (c.id === self?.id) continue;
    if (predicate.relation === "enemy" && !c.isEnemy) continue;
    if (!(c.distanceFeet <= radius)) continue;
    if (!matchesCreatureFilter(predicate.filter, c.actor, { ...ctx, name: c.name })) continue;
    hits.push({ ...c, matchedBy: predicate.filter?.traitOrName ? traitOrNameMatchedBy(predicate.filter, c.actor, c.name) : null });
  }
  return hits;
}

/** The nearest hit: distance, then lowest `hp`, then `id`. Empty -> null. */
export function pickNearest(hits) {
  if (!Array.isArray(hits) || !hits.length) return null;
  return [...hits].sort((a, b) => a.distanceFeet - b.distanceFeet || a.hp - b.hp || String(a.id).localeCompare(String(b.id)))[0];
}

// ---- table ----------------------------------------------------------------

const HEAL_RE = /^(?:\d+|\d+d\d+(?:\+\d+)?)$/;
const SAVES = ["fortitude", "reflex", "will"];
const RELATIONS = ["enemy", "any"];
const FILTER_KEYS = ["states", "emotionEffect", "persistentDamage", "traitOrName"];

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function filterProblems(f) {
  const p = [];
  if (!isObj(f)) return ["filter must be an object"];
  const keys = Object.keys(f);
  if (keys.length !== 1 || !FILTER_KEYS.includes(keys[0])) return [`filter must have exactly one of ${FILTER_KEYS.join("/")}`];
  const [k] = keys;
  if (k === "states" && !(Array.isArray(f.states) && f.states.length && f.states.every(isStr))) p.push("filter.states must be a non-empty list of slugs");
  if (k === "emotionEffect" && f.emotionEffect !== true) p.push("filter.emotionEffect must be true");
  if (k === "persistentDamage" && !isStr(f.persistentDamage)) p.push("filter.persistentDamage must be a damage type");
  if (k === "traitOrName") {
    const t = f.traitOrName;
    if (!isObj(t) || !isStr(t.trait) || !isStr(t.name)) p.push("filter.traitOrName needs trait and name");
    else noExtra(t, ["trait", "name"], "filter.traitOrName", p);
  }
  return p;
}

function requirementProblems(r) {
  const p = [];
  if (!isObj(r) || r.type !== "creatureNear") return [`requirement type must be "creatureNear"`];
  noExtra(r, ["type", "within", "relation", "filter", "auraSlug"], "creatureNear", p);
  if (!RELATIONS.includes(r.relation)) p.push(`creatureNear: relation must be one of ${RELATIONS.join("/")}`);
  const hasWithin = r.within !== undefined;
  const hasAura = r.auraSlug !== undefined;
  if (hasWithin === hasAura) p.push("creatureNear: needs exactly one of within or auraSlug");
  if (hasWithin && !(typeof r.within === "number" && r.within > 0)) p.push("creatureNear: within must be a positive number");
  if (hasAura && !isStr(r.auraSlug)) p.push("creatureNear: auraSlug must be a slug");
  p.push(...filterProblems(r.filter));
  return p;
}

function riderProblems(r) {
  const p = [];
  if (!isObj(r)) return ["rider must be an object"];
  switch (r.kind) {
    case "basicSaveDamage":
      noExtra(r, ["kind", "formula", "damageType", "save", "dc"], "rider basicSaveDamage", p);
      if (!HEAL_RE.test(String(r.formula))) p.push("rider basicSaveDamage: formula must be a number or dice formula");
      if (!isStr(r.damageType)) p.push("rider basicSaveDamage: damageType required");
      if (!SAVES.includes(r.save)) p.push(`rider basicSaveDamage: save must be one of ${SAVES.join("/")}`);
      if (!posInt(r.dc)) p.push("rider basicSaveDamage: dc must be a positive integer");
      return p;
    case "saveCondition":
      noExtra(r, ["kind", "save", "dc", "condition", "failureValue", "criticalFailureValue", "saveOnlyWhenMatchedBy"], "rider saveCondition", p);
      if (!SAVES.includes(r.save)) p.push(`rider saveCondition: save must be one of ${SAVES.join("/")}`);
      if (!posInt(r.dc)) p.push("rider saveCondition: dc must be a positive integer");
      if (!isStr(r.condition)) p.push("rider saveCondition: condition required");
      if (!posInt(r.failureValue)) p.push("rider saveCondition: failureValue must be a positive integer");
      if (!posInt(r.criticalFailureValue)) p.push("rider saveCondition: criticalFailureValue must be a positive integer");
      if (r.saveOnlyWhenMatchedBy !== undefined && r.saveOnlyWhenMatchedBy !== "trait") p.push(`rider saveCondition: saveOnlyWhenMatchedBy must be "trait"`);
      return p;
    default:
      return [`rider kind ${JSON.stringify(r.kind)} is not one of basicSaveDamage/saveCondition`];
  }
}

/** #3234: `endToggle` is `{ ability }`, the name of the actor's own item whose prose toggle (Go Dark) is turned off. */
function endToggleProblems(t) {
  const p = [];
  if (!isObj(t)) return ["endToggle must be { ability }"];
  noExtra(t, ["ability"], "endToggle", p);
  if (!isStr(t.ability)) p.push("endToggle.ability must be the ability's name");
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "requirements", "turnStartOnly", "healFormula", "healPerMatch", "rider", "effectUuid", "tempHp", "tempHpFromEffect", "gmNote", "endToggle", "reviewer", "fixture"], "entry", p);
  if (!/^nearby-creature\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be nearby-creature|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be an integer 0-3 (0 is a free action)");
  if (!Array.isArray(e.requirements) || !e.requirements.length) p.push("requirements must be a non-empty list of creatureNear predicates");
  else e.requirements.forEach((r, i) => p.push(...requirementProblems(r).map((m) => `requirements[${i}]: ${m}`)));
  if (e.turnStartOnly !== undefined && e.turnStartOnly !== true) p.push("turnStartOnly must be true");
  if (e.healFormula !== undefined && !HEAL_RE.test(String(e.healFormula))) p.push("healFormula must be a number or dice formula");
  if (e.healPerMatch !== undefined) {
    // #2033: heal `amount` per qualifying creature, to a total of `max`
    const h = e.healPerMatch;
    if (e.healFormula !== undefined) p.push("healPerMatch is exclusive with healFormula");
    if (!isObj(h)) p.push("healPerMatch must be { amount, max }");
    else {
      noExtra(h, ["amount", "max"], "healPerMatch", p);
      if (!posInt(h.amount)) p.push("healPerMatch.amount must be a positive integer");
      if (!posInt(h.max) || (posInt(h.amount) && h.max < h.amount)) p.push("healPerMatch.max must be a positive integer >= amount");
    }
  }
  if (e.rider !== undefined) p.push(...riderProblems(e.rider));
  if (e.effectUuid !== undefined && !(typeof e.effectUuid === "string" && LINKED_EFFECT_UUID_RE.test(e.effectUuid))) p.push("effectUuid must be a bestiary-effects item UUID");
  if (e.tempHp !== undefined && !posInt(e.tempHp)) p.push("tempHp must be a positive integer");
  if (e.tempHpFromEffect !== undefined && typeof e.tempHpFromEffect !== "boolean") p.push("tempHpFromEffect must be a boolean");
  if (e.gmNote !== undefined && !isStr(e.gmNote)) p.push("gmNote must be a non-empty string");
  if (e.endToggle !== undefined) p.push(...endToggleProblems(e.endToggle));
  if (!isStr(e.reviewer)) p.push("reviewer required");
  if (e.healFormula === undefined && e.healPerMatch === undefined && e.rider === undefined && e.effectUuid === undefined && e.tempHp === undefined) p.push("entry must have a healFormula, healPerMatch, rider, effectUuid or tempHp");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate
 * entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateNearbyTable(raw) {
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
 * entries (no nearby-creature ability is offered); failures are not cached. */
export async function loadNearbyTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-nearby-creature-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateNearbyTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1687: skipping nearby-creature table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1687: nearby-creature table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadNearbyTable` has resolved. */
export function getNearbyTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setNearbyTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function matchNearbyEntry(entries, item) {
  if (!item || !Array.isArray(entries) || !entries.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return entries.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** One line telling the reasoning model what `entry` does for `hit` (the nearest matching creature); `count` is the live number of matches (#2033). */
export function describeNearbyEntry(entry, name, hit, count = 0) {
  const who = hit?.name ?? hit?.id;
  const parts = [];
  if (entry.healFormula) parts.push(`regains ${entry.healFormula} HP`);
  if (entry.healPerMatch) {
    const { amount, max } = entry.healPerMatch;
    parts.push(`regains ${amount} HP per enemy with a listed condition (${count} now, ${Math.min(max, amount * count)} HP)`);
  }
  if (entry.tempHp) parts.push(`${entry.tempHp} temporary HP`);
  if (entry.effectUuid) parts.push("gains its effect");
  const r = entry.rider;
  if (r?.kind === "basicSaveDamage") parts.push(`${who} takes ${r.formula} ${r.damageType} (basic DC ${r.dc} ${r.save} save)`);
  if (r?.kind === "saveCondition") {
    parts.push(r.saveOnlyWhenMatchedBy && hit?.matchedBy !== r.saveOnlyWhenMatchedBy
      ? `${who} is consumed for its sap (no save)`
      : `${who} makes a DC ${r.dc} ${r.save} save or becomes ${r.condition} ${r.failureValue}`);
  }
  if (entry.endToggle) parts.push(`${entry.endToggle.ability} ends if it is on`);
  return `${name}: ${parts.join("; ")}`;
}
