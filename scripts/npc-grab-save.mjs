/**
 * #2023: the NPC grabbed-creature save abilities (Take Root, Crush Chitin, Suck Innards). The pure part: the
 * reviewed table (data/npc-grab-save-abilities.json) pinned per item by `descriptionHash`, its validator, loader
 * and matcher, and the offer rule. No Foundry imports; the executor is npc-grab-save-apply.mjs and the wiring is
 * in dungeon-combat.mjs. Shaped like npc-drain.mjs (#1684), whose `drainStep` the executor reuses.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const ABILITIES = Object.freeze(["takeRoot", "crushChitin", "suckInnards"]);
export const REQUIRES = Object.freeze(["heldGrabbedOrRestrained", "grabbedParalyzedRestrainedUnconsciousOrWilling"]);
export const FAIL_CONDITIONS = Object.freeze(["drained", "enfeebled"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const DAMAGE_RE = /^\d+d\d+(?:\+\d+)?$/;

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "ability", "name", "descriptionHash", "requires", "save", "dc", "damage", "onFail", "healOnFail", "healAtDamage", "bypass", "acPenaltyOnFail", "reviewer", "fixture"], "entry", p);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (!ABILITIES.includes(e.ability)) p.push(`ability must be one of ${ABILITIES.join("/")}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!REQUIRES.includes(e.requires)) p.push(`requires must be one of ${REQUIRES.join("/")}`);
  if (e.save !== "fortitude") p.push("save must be fortitude");
  if (!posInt(e.dc)) p.push("dc must be a positive integer");
  const d = e.damage;
  if (!isObj(d) || !DAMAGE_RE.test(String(d.formula)) || !isStr(d.type)) p.push("damage must be { formula, type }");
  else noExtra(d, ["formula", "type"], "damage", p);
  if (e.onFail !== undefined) {
    const f = e.onFail;
    if (!isObj(f)) p.push("onFail must be an object");
    else {
      noExtra(f, ["conditionSlug", "start", "killAt"], "onFail", p);
      if (!FAIL_CONDITIONS.includes(f.conditionSlug)) p.push(`onFail.conditionSlug must be one of ${FAIL_CONDITIONS.join("/")}`);
      if (!posInt(f.start)) p.push("onFail.start must be a positive integer");
      if (!posInt(f.killAt)) p.push("onFail.killAt must be a positive integer");
    }
  }
  if (e.healOnFail !== undefined && !posInt(e.healOnFail)) p.push("healOnFail must be a positive integer");
  if (e.healAtDamage !== undefined) {
    const h = e.healAtDamage;
    if (!isObj(h)) p.push("healAtDamage must be an object");
    else {
      noExtra(h, ["threshold", "amount"], "healAtDamage", p);
      if (!posInt(h.threshold) || !posInt(h.amount)) p.push("healAtDamage needs a positive threshold and amount");
    }
  }
  if (e.bypass !== undefined) {
    if (!isObj(e.bypass) || !posInt(e.bypass.amount)) p.push("bypass must be { amount } with a positive integer");
    else noExtra(e.bypass, ["amount"], "bypass", p);
  }
  if (e.acPenaltyOnFail !== undefined) {
    const a = e.acPenaltyOnFail;
    if (!isObj(a)) p.push("acPenaltyOnFail must be an object");
    else {
      noExtra(a, ["value", "rounds", "effectUuid"], "acPenaltyOnFail", p);
      if (!(Number.isInteger(a.value) && a.value < 0)) p.push("acPenaltyOnFail.value must be a negative integer");
      if (!posInt(a.rounds)) p.push("acPenaltyOnFail.rounds must be a positive integer");
      if (!/^Compendium\.[\w.-]+\.Item\.[A-Za-z0-9]+$/.test(String(a.effectUuid))) p.push("acPenaltyOnFail.effectUuid must be a compendium Item uuid");
    }
  }
  // Each ability has the riders its text gives, no more and no fewer.
  if (e.ability === "takeRoot") {
    if (e.onFail === undefined || e.healOnFail === undefined) p.push("takeRoot needs onFail and healOnFail");
    if (e.requires !== "heldGrabbedOrRestrained") p.push("takeRoot requires heldGrabbedOrRestrained");
  }
  if (e.ability === "crushChitin") {
    if (e.bypass === undefined || e.acPenaltyOnFail === undefined) p.push("crushChitin needs bypass and acPenaltyOnFail");
    if (e.requires !== "heldGrabbedOrRestrained") p.push("crushChitin requires heldGrabbedOrRestrained");
  }
  if (e.ability === "suckInnards") {
    if (e.healAtDamage === undefined) p.push("suckInnards needs healAtDamage");
    if (e.requires !== "grabbedParalyzedRestrainedUnconsciousOrWilling") p.push("suckInnards requires the wider target list");
  }
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateGrabSaveTable(raw) {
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
export async function loadGrabSaveTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-grab-save-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateGrabSaveTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2023: skipping grab-save table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2023: grab-save table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadGrabSaveTable` has resolved. */
export function getGrabSaveTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setGrabSaveTable(entries) {
  TABLE_CACHE = entries;
}

const CHECK_RE = /@Check\[fortitude\|dc:(\d+)\|basic\]/;
const DAMAGE_ENRICHER_RE = /@Damage\[\(?(\d+d\d+(?:\+\d+)?)\)?\[([a-z]+)\]\]/;

/**
 * The entry whose name and description hash both match `item`, and whose DC and damage equal the numbers the
 * item's own `@Check` and first `@Damage` enrichers carry; null otherwise (a changed number drops the entry).
 */
export function grabSaveEntryFor(item, table = getGrabSaveTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const html = String(item.system?.description?.value ?? "");
  const hash = descriptionHash(html);
  const entry = table.find((e) => e.name === item.name && e.descriptionHash === hash);
  if (!entry) return null;
  const dc = html.match(CHECK_RE);
  const dmg = html.match(DAMAGE_ENRICHER_RE);
  if (!dc || Number(dc[1]) !== entry.dc) return null;
  if (!dmg || dmg[1] !== entry.damage.formula || dmg[2] !== entry.damage.type) return null;
  return entry;
}

const HELD_CONDITIONS = Object.freeze(["grabbed", "restrained"]);
const WIDE_CONDITIONS = Object.freeze(["grabbed", "paralyzed", "restrained", "unconscious"]);

/**
 * The creatures `combatant` can use the reviewed ability `entry` on right now (#2023). `pool` is the candidate
 * combatants (the caller passes the user's opponents: a willing or allied creature is never drained, as in
 * #1684). `deps`: `heldIds(combatant) -> id[]` (the creatures the user really holds, from the live grab
 * record), `hasCondition(actor, slug) -> boolean`, `inReach(combatant, target) -> boolean`.
 *
 * `heldGrabbedOrRestrained` (Take Root, Crush Chitin): the target must be held by THIS user and still carry
 * Grabbed or Restrained; a creature Grabbed by someone else, or whose holder is unreadable, is excluded.
 * `grabbedParalyzedRestrainedUnconsciousOrWilling` (Suck Innards): any creature that is Grabbed, Paralyzed,
 * Restrained or Unconscious, held by anyone.
 */
export function grabSaveTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool)) return [];
  const held = new Set(entry.requires === "heldGrabbedOrRestrained" ? deps.heldIds(combatant) ?? [] : []);
  return pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (entry.requires === "heldGrabbedOrRestrained") {
      if (!held.has(target.id)) return false;
      if (!HELD_CONDITIONS.some((slug) => deps.hasCondition(target.actor, slug))) return false;
    } else if (!WIDE_CONDITIONS.some((slug) => deps.hasCondition(target.actor, slug))) return false;
    return deps.inReach(combatant, target);
  });
}

/** The one-line summary the reasoning model sees for an offered grab-save ability. */
export function describeGrabSaveOffer(entry, targetName) {
  const dmg = `${entry.damage.formula} ${entry.damage.type} damage (basic Fortitude DC ${entry.dc})`;
  switch (entry.ability) {
    case "takeRoot": {
      const cond = entry.onFail.conditionSlug.charAt(0).toUpperCase() + entry.onFail.conditionSlug.slice(1);
      return `${targetName} takes ${dmg}; on a failure it becomes ${cond} ${entry.onFail.start} (or the value rises by 1; at ${entry.onFail.killAt} it dies) and the user regains ${entry.healOnFail} HP`;
    }
    case "crushChitin":
      return `${targetName} takes ${dmg} that ignores the first ${entry.bypass.amount} of Hardness or physical resistance; on a failure it takes ${entry.acPenaltyOnFail.value} circumstance to AC for ${entry.acPenaltyOnFail.rounds} round`;
    default:
      return `${targetName} takes ${dmg}; if it takes at least ${entry.healAtDamage.threshold} damage the user regains ${entry.healAtDamage.amount} HP`;
  }
}
