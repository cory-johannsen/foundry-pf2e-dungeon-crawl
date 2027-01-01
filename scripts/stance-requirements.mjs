/**
 * #3124: a stance's own Requirements, checked when a player enters it (the system's "apply effect" button checks none; pf2e 8.7.2 only
 * says a stance lasts "until its requirements (if any) are violated"). A reviewed table (data/stance-requirements.json, schema in
 * data/schema/) lists, per stance feat, the Requirements as predicates from a small closed vocabulary; a pure evaluator reads the actor
 * and returns `{ ok, failed }`. An entry applies only while the feat's description hash still matches (a drifted text turns it off: the
 * stance is allowed, unchecked). `ok` is null when a value cannot be read; the guard then allows the stance and notes it.
 *
 * This module only answers the question; entering is checked by scripts/stance-guard.mjs and a stance whose requirement is later violated
 * is ended by scripts/stance-requirement-watch.mjs (#3129). `NOT_ENFORCEABLE_STANCES` records the stances whose Requirements the module
 * cannot read from the actor, each with its reason; they are never refused or ended.
 * Pure: no Foundry globals except `fetch` in the loader. Never imports dungeon-combat.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { MOUNTAIN_STANCE_FEAT_SLUG, MOUNTAIN_STANCE_HASH, isUnarmoredForStance, touchingGround } from "./mountain-stance.mjs";
import { troopHasCondition } from "./troop-segments.mjs"; // #3480
import { unitedCompanionOf } from "./united-companions.mjs"; // #4015

const MODULE_ID = "pf2e-dungeon-crawl";

/** The 6 of the 45 Requirements-carrying stances (pf2e 8.7.2) whose requirement the module cannot read; hashes are of the real feats. */
export const NOT_ENFORCEABLE_STANCES = Object.freeze([
  { slug: "anchor-stance", name: "Anchor Stance", descriptionHash: "0b1d9b78d07f1f", reason: "\"You're in or under water\": the module reads no per-token water state." },
  { slug: "forests-heart", name: "Forest's Heart", descriptionHash: "1a35a6e89f9a86", reason: "needs an attuned apparition that grants Forest Lore or Herbalism Lore: the apparition's skills are not read from the actor." },
  { slug: "jesters-gambol", name: "Jester's Gambol", descriptionHash: "1b2846ad076464", reason: "needs an attuned apparition that grants Circus Lore or Fey Lore: the apparition's skills are not read from the actor." },
  { slug: "intensified-element-stance", name: "Intensified Element Stance", descriptionHash: "043bfc9ae2f1cc", reason: "needs elemental medicine received during the last daily preparations: no record of daily preparations is kept." },
  { slug: "rough-terrain-stance", name: "Rough Terrain Stance", descriptionHash: "157081b9d22dd6", reason: "needs a terrain attunement benefit gained this turn (and is checked only on entering): no per-turn record of attunement benefits is kept." },
  { slug: "spear-of-doom", name: "Spear of Doom", descriptionHash: "1de641a5cb8f8e", reason: "needs a hit of the cursed weakness's damage type within the last round and Doomed 1 or greater: no damage-type history is read." },
].map((s) => Object.freeze(s)));

const slugOf = (item) => item?.slug ?? item?.system?.slug ?? null;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

// ---------- the live reads (pf2e 8.7.2: equipped.carryType/handsHeld, system.range, reload.value, conditions) ----------

/** pf2e's `handsHeld`: `carryType === "held"` ? `handsHeld ?? 1` : 0. */
const handsHeldOf = (item) => {
  const eq = item?.system?.equipped;
  return eq && eq.carryType === "held" ? Number(eq.handsHeld ?? 1) || 0 : 0;
};

/** The worn armor: `{ read, armor }` (read false when neither `wornArmor` nor an armor list exists). */
function wornArmorOf(actor) {
  if (!actor) return { read: false, armor: null };
  if (actor.wornArmor !== undefined) return { read: true, armor: actor.wornArmor };
  if (Array.isArray(actor.itemTypes?.armor)) return { read: true, armor: actor.itemTypes.armor.find((a) => a?.system?.equipped?.carryType === "worn" && a.system.equipped.inSlot !== false) ?? null };
  return { read: false, armor: null };
}

/** Whether the actor has a condition: null when the conditions cannot be read. */
function hasCondition(actor, slug) {
  if (!actor?.conditions || typeof actor.conditions[Symbol.iterator] !== "function") return null;
  return troopHasCondition(actor, slug);
}

/** Every item with something in a hand (weapons, shields, held gear); null when the item list cannot be read. */
function heldItemsOf(actor) {
  const types = actor?.itemTypes;
  if (!isObj(types) || !Array.isArray(types.weapon)) return null;
  return Object.values(types).flat().filter((i) => handsHeldOf(i) > 0);
}

/** Tri-state AND: false if any false, else null if any null, else true. */
const all = (xs) => (xs.includes(false) ? false : xs.includes(null) ? null : true);
/** Tri-state OR: true if any true, else null if any null, else false. */
const any = (xs) => (xs.includes(true) ? true : xs.includes(null) ? null : false);

const traitsOf = (w) => {
  const v = w?.system?.traits?.value;
  return v && typeof v[Symbol.iterator] === "function" ? Array.from(v) : null;
};

/** One weapon against one filter set: true, false, or null (a needed field absent). */
function weaponMatches(w, f) {
  const sys = w?.system;
  if (!sys) return null;
  const checks = [];
  if (f.kind !== undefined) checks.push(sys.range === undefined ? null : (!!sys.range === (f.kind === "ranged")));
  if (f.baseItems !== undefined) checks.push(sys.baseItem === undefined ? null : f.baseItems.includes(sys.baseItem));
  if (f.group !== undefined) checks.push(sys.group === undefined ? null : sys.group === f.group);
  if (f.category !== undefined) checks.push(sys.category === undefined ? null : sys.category === f.category);
  if (f.traits !== undefined) { const t = traitsOf(w); checks.push(t === null ? null : f.traits.every((x) => t.includes(x))); }
  if (f.hands !== undefined) checks.push(handsHeldOf(w) === f.hands);
  if (f.reload !== undefined) checks.push(sys.reload === undefined ? null : String(sys.reload?.value) === String(f.reload));
  return all(checks);
}
/** A predicate's own filter set, then its alternatives (any one). */
function weaponMatchesPredicate(w, r) {
  const own = weaponMatches(w, r);
  return r.alternatives ? all([own, any(r.alternatives.map((a) => weaponMatches(w, a)))]) : own;
}

// ---------- the predicates ----------

const bad = (fact) => ({ ok: false, fact });
const PREDICATES = {
  unarmored(_r, actor) {
    const v = isUnarmoredForStance(actor);
    return v === null ? { ok: null } : v ? { ok: true } : bad("you are wearing armor");
  },
  wearingArmor(_r, actor) {
    const v = isUnarmoredForStance(actor);
    return v === null ? { ok: null } : v ? bad("you are not wearing armor") : { ok: true };
  },
  notEncumberedNoMediumHeavy(_r, actor) {
    const facts = [];
    const enc = hasCondition(actor, "encumbered");
    if (enc === true) facts.push("you are encumbered");
    const { read, armor } = wornArmorOf(actor);
    const category = armor?.system?.category;
    if (read && (category === "medium" || category === "heavy")) facts.push(`you are wearing ${category} armor`);
    if (facts.length) return bad(facts.join(" and "));
    return enc === null || !read ? { ok: null } : { ok: true };
  },
  touchingGround(_r, _actor, tokenDoc) {
    const v = touchingGround(tokenDoc);
    return v === null ? { ok: null } : v ? { ok: true } : bad("you are not touching the ground");
  },
  wieldingShield(r, actor) {
    let shield;
    if (actor?.heldShield !== undefined) shield = actor.heldShield;
    else if (Array.isArray(actor?.itemTypes?.shield)) shield = actor.itemTypes.shield.find((s) => handsHeldOf(s) > 0) ?? null;
    else return { ok: null };
    const what = r.baseItem ? `a ${r.baseItem}` : "a shield";
    if (!shield) return bad(`you are not wielding ${what}`);
    if (r.baseItem && (shield.system?.baseItem ?? slugOf(shield)) !== r.baseItem) return bad(`you are not wielding ${what}`);
    return { ok: true };
  },
  wieldingWeapon(r, actor) {
    const weapons = actor?.itemTypes?.weapon;
    if (!Array.isArray(weapons)) return { ok: null };
    const held = weapons.filter((w) => handsHeldOf(w) > 0);
    const need = r.count ?? 1;
    const verdicts = held.map((w) => weaponMatchesPredicate(w, r));
    const yes = verdicts.filter((v) => v === true).length;
    if (yes >= need) return { ok: true };
    if (yes + verdicts.filter((v) => v === null).length >= need) return { ok: null };
    if (!held.length) return bad("you are not wielding a weapon");
    return bad(need > 1 ? "you are not wielding enough qualifying weapons" : "the weapon you are wielding does not qualify");
  },
  onlyWielding(r, actor) {
    const held = heldItemsOf(actor);
    if (held === null) return { ok: null };
    if (!held.length) return bad("you are not wielding anything");
    if (held.length > 1) return bad("you are holding more than that one weapon");
    const [item] = held;
    if (item.type !== "weapon") return bad("what you are holding is not a qualifying weapon");
    const v = weaponMatches(item, r);
    return v === null ? { ok: null } : v ? { ok: true } : bad("the weapon you are wielding does not qualify");
  },
  handsFree(r, actor) {
    const held = heldItemsOf(actor);
    if (held === null) return { ok: null };
    const free = 2 - held.reduce((n, i) => n + handsHeldOf(i), 0);
    return free >= r.min ? { ok: true } : bad(r.min > 1 ? `you do not have ${r.min} hands free` : "you do not have a free hand");
  },
  notCondition(r, actor) {
    const v = hasCondition(actor, r.condition);
    return v === null ? { ok: null } : v ? bad(`you are ${r.condition}`) : { ok: true };
  },
  // #4015: "You and your united companion are within 15 feet of each other" (Unified Stance). The companion is found through the pair flag (united-companions.mjs).
  unitedCompanionWithin(r, actor, tokenDoc) {
    const scene = tokenDoc?.parent ?? null;
    if (!scene) return { ok: null };
    const found = unitedCompanionOf(actor, scene, { ownToken: tokenDoc, scenes: globalThis.game?.scenes });
    if (found.ok === null) return { ok: null };
    if (found.ok === false) return bad(found.why);
    return found.feet <= r.feet ? { ok: true } : bad(`your united companion is ${found.feet} feet away`);
  },
  notTrait(r, actor) {
    const traits = actor?.system?.traits?.value;
    if (!traits || typeof traits[Symbol.iterator] !== "function") return { ok: null };
    return Array.from(traits).includes(r.trait) ? bad(`you are ${r.trait}`) : { ok: true };
  },
};

/** The closed vocabulary: predicate -> its allowed fields (the validator and the JSON schema both follow this). */
const FILTER_FIELDS = ["kind", "baseItems", "group", "category", "traits", "hands", "reload"];
export const STANCE_PREDICATE_FIELDS = Object.freeze({
  unarmored: [], wearingArmor: [], notEncumberedNoMediumHeavy: [], touchingGround: [],
  wieldingShield: ["baseItem"],
  wieldingWeapon: [...FILTER_FIELDS, "count", "alternatives"],
  onlyWielding: [...FILTER_FIELDS],
  handsFree: ["min"],
  notCondition: ["condition"],
  notTrait: ["trait"],
  unitedCompanionWithin: ["feet"],
});

/**
 * `{ ok, failed }`: ok false when any predicate fails (`failed`: `{ predicate, fact }` per failure), null when none failed but a value
 * could not be read (or the predicate is unknown), true when all hold.
 */
export function evaluateStanceRequirement(entry, actor, tokenDoc = null) {
  const failed = [];
  const verdicts = [];
  for (const r of entry?.requires ?? []) {
    const fn = Object.hasOwn(PREDICATES, r?.predicate) ? PREDICATES[r.predicate] : null;
    let res;
    try { res = fn ? fn(r, actor, tokenDoc) : { ok: null }; } catch { res = { ok: null }; }
    verdicts.push(res.ok);
    if (res.ok === false) failed.push({ predicate: r.predicate, fact: res.fact });
  }
  return { ok: all(verdicts), failed };
}

/** "<Feat> needs you <requirement>, but <failed facts>, so the stance was not entered." (the unreadable note when `ok` is null). */
export function stanceRequirementMessage(featName, entry, result) {
  const need = entry?.requirement ?? "to meet its requirement";
  if (result?.ok === null) return `${featName} needs you ${need}: that could not be read, check it by hand.`;
  return `${featName} needs you ${need}, but ${(result?.failed ?? []).map((f) => f.fact).join(" and ")}, so the stance was not entered.`;
}

/** The table entry for an actor's feat: its slug and the hash of its description must both match; a drifted text gives null. */
export function stanceRequirementEntryFor(feat, table = getStanceRequirementTable()) {
  const slug = slugOf(feat);
  if (!slug || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(feat?.system?.description?.value);
  return table.find((e) => e.featSlug === slug && e.descriptionHash === hash) ?? null;
}

// ---------- validation and loading ----------

const ENTRY_KEYS = ["key", "name", "featSlug", "descriptionHash", "requirement", "requires", "reviewer"];
const strList = (v) => Array.isArray(v) && v.length > 0 && v.every(isStr);

function filterProblems(f, where, allowed) {
  const p = [];
  for (const k of Object.keys(f)) if (!allowed.includes(k) && k !== "predicate") p.push(`${where}: unknown field ${k}`);
  if (f.kind !== undefined && !["melee", "ranged"].includes(f.kind)) p.push(`${where}: kind must be melee or ranged`);
  if (f.baseItems !== undefined && !strList(f.baseItems)) p.push(`${where}: baseItems must be a non-empty string list`);
  if (f.traits !== undefined && !strList(f.traits)) p.push(`${where}: traits must be a non-empty string list`);
  if (f.group !== undefined && !isStr(f.group)) p.push(`${where}: group must be a string`);
  if (f.category !== undefined && !isStr(f.category)) p.push(`${where}: category must be a string`);
  if (f.hands !== undefined && ![1, 2].includes(f.hands)) p.push(`${where}: hands must be 1 or 2`);
  if (f.reload !== undefined && !(Number.isInteger(f.reload) && f.reload >= 0)) p.push(`${where}: reload must be a non-negative integer`);
  return p;
}

function requireProblems(r, where) {
  if (!isObj(r) || !Object.hasOwn(STANCE_PREDICATE_FIELDS, r.predicate)) return [`${where}: unknown predicate ${JSON.stringify(r?.predicate)}`];
  const allowed = STANCE_PREDICATE_FIELDS[r.predicate];
  const p = filterProblems(r, where, allowed);
  if (r.count !== undefined && !(Number.isInteger(r.count) && r.count >= 1 && r.count <= 2)) p.push(`${where}: count must be 1 or 2`);
  if (r.alternatives !== undefined) {
    if (!Array.isArray(r.alternatives) || r.alternatives.length < 2) p.push(`${where}: alternatives must list at least two filter sets`);
    else r.alternatives.forEach((a, i) => { if (!isObj(a) || !Object.keys(a).length) p.push(`${where}.alternatives[${i}]: a non-empty filter set is required`); else p.push(...filterProblems(a, `${where}.alternatives[${i}]`, FILTER_FIELDS)); });
  }
  if (r.baseItem !== undefined && !isStr(r.baseItem)) p.push(`${where}: baseItem must be a string`);
  if (r.predicate === "handsFree" && !(Number.isInteger(r.min) && r.min >= 1 && r.min <= 2)) p.push(`${where}: min must be 1 or 2`);
  if (r.predicate === "notCondition" && !(isStr(r.condition) && SLUG_RE.test(r.condition))) p.push(`${where}: condition must be a slug`);
  if (r.predicate === "unitedCompanionWithin" && !(Number.isInteger(r.feet) && r.feet >= 5 && r.feet <= 120 && r.feet % 5 === 0)) p.push(`${where}: feet must be a multiple of 5 from 5 to 120`);
  if (r.predicate === "notTrait" && !(isStr(r.trait) && SLUG_RE.test(r.trait))) p.push(`${where}: trait must be a slug`);
  return p;
}

/** `{ entries, problems }`: the valid entries of a raw table; an invalid entry is skipped and named in `problems`. */
export function validateStanceRequirementTable(raw) {
  const problems = [];
  const entries = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table: an object with an entries array is required"] };
  for (const k of Object.keys(raw)) if (!["version", "note", "entries"].includes(k)) problems.push(`table: unknown field ${k}`);
  const seenKeys = new Set();
  const seenFeats = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entry ${i}${isStr(e?.key) ? ` (${e.key})` : ""}`;
    const p = [];
    if (!isObj(e)) return problems.push(`${where}: an object is required`);
    for (const k of Object.keys(e)) if (!ENTRY_KEYS.includes(k)) p.push(`${where}: unknown field ${k}`);
    if (!(isStr(e.key) && SLUG_RE.test(e.key))) p.push(`${where}: key must be a slug`);
    if (!isStr(e.name)) p.push(`${where}: name required`);
    if (!(isStr(e.featSlug) && SLUG_RE.test(e.featSlug))) p.push(`${where}: featSlug must be a slug`);
    if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push(`${where}: descriptionHash must be 14 hex digits`);
    if (!isStr(e.requirement)) p.push(`${where}: requirement text required`);
    if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push(`${where}: reviewer note required`);
    if (!Array.isArray(e.requires) || !e.requires.length) p.push(`${where}: requires must list at least one predicate`);
    else e.requires.forEach((r, j) => p.push(...requireProblems(r, `${where}.requires[${j}]`)));
    if (!p.length && (seenKeys.has(e.key) || seenFeats.has(`${e.featSlug}:${e.descriptionHash}`))) p.push(`${where}: duplicate key or feat and descriptionHash`);
    if (p.length) return problems.push(...p);
    seenKeys.add(e.key);
    seenFeats.add(`${e.featSlug}:${e.descriptionHash}`);
    entries.push(e);
  });
  return { entries, problems };
}

/** Mountain Stance's row: the floor of the table, used until the shipped table has loaded (or when it cannot); the shipped row equals it. */
export const MOUNTAIN_STANCE_ENTRY = Object.freeze({
  key: "mountain-stance", name: "Mountain Stance", featSlug: MOUNTAIN_STANCE_FEAT_SLUG, descriptionHash: MOUNTAIN_STANCE_HASH,
  requirement: "unarmored and touching the ground",
  requires: Object.freeze([Object.freeze({ predicate: "unarmored" }), Object.freeze({ predicate: "touchingGround" })]),
  reviewer: "#3124: \"You are unarmored and touching the ground\"",
});

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and leaves Mountain Stance's built-in row as the only entry. */
export async function loadStanceRequirementTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/stance-requirements.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateStanceRequirementTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #3124: skipping stance-requirements ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #3124: stance requirement table unavailable:`, err?.message ?? err);
    return [MOUNTAIN_STANCE_ENTRY];
  }
}

/** The loaded table, or Mountain Stance's row alone before `loadStanceRequirementTable` has resolved. */
export function getStanceRequirementTable() {
  return TABLE_CACHE ?? [MOUNTAIN_STANCE_ENTRY];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setStanceRequirementTable(entries) {
  TABLE_CACHE = entries;
}
