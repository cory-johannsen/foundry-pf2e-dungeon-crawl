/**
 * #2316: the Desmohund's Glide and Flying Leap (pf2e 8.7.2, Shades of Blood bestiary book 1).
 *
 * Glide (1 action, move): "The desmohund glides through the air, moving 5 feet toward the ground and up to 30 feet
 * forward. Provided the desmohund spends at least 1 action Gliding each round, they remain in the air at the end of
 * each turn. When determining damage from falls, a desmohund always treats falls as if they were 20 feet shorter."
 * Flying Leap (2 actions): "The desmohund Leaps 10 feet into the air and then Glides."
 *
 * The pure part: the reviewed table (data/npc-glide-abilities.json) pinned per item by name and `descriptionHash`
 * (the Wereant Disciple's different Flying Leap matches neither entry), its validator, loader and matcher, and the
 * elevation arithmetic and offer rule. No Foundry imports and no import of the combat code; the executor is
 * combat-glide.mjs and the wiring is in dungeon-combat.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { troopConditions } from "./troop-segments.mjs"; // #3480

const MODULE_ID = "pf2e-dungeon-crawl";

export const ABILITIES = Object.freeze(["glide", "flyingLeap"]);
/** The conditions that stop a Glide or Flying Leap (the same three that stop the module's Leap, #1880). */
export const GLIDE_BLOCKING_CONDITIONS = Object.freeze(["immobilized", "grabbed", "restrained"]);
/** The actor flag that records a Glide this turn: `{ round, turn }`. */
export const GLIDED_FLAG = "glidedTurn";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "ability", "name", "descriptionHash", "cost", "glideFeet", "descendFeet", "leapUpFeet", "fallReductionFeet", "reviewer", "fixture"], "entry", p);
  if (!/^glide\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be glide|<slug>");
  if (!ABILITIES.includes(e.ability)) p.push(`ability must be one of ${ABILITIES.join("/")}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be 1 to 3");
  if (!posInt(e.glideFeet)) p.push("glideFeet must be a positive integer");
  if (!posInt(e.descendFeet)) p.push("descendFeet must be a positive integer");
  if (e.leapUpFeet !== undefined && !posInt(e.leapUpFeet)) p.push("leapUpFeet must be a positive integer");
  if (e.fallReductionFeet !== undefined && !posInt(e.fallReductionFeet)) p.push("fallReductionFeet must be a positive integer");
  // Each ability has the numbers its text gives, no more and no fewer.
  if (e.ability === "flyingLeap" && e.leapUpFeet === undefined) p.push("flyingLeap needs leapUpFeet");
  if (e.ability === "flyingLeap" && e.fallReductionFeet !== undefined) p.push("flyingLeap must not carry fallReductionFeet (the Glide text gives it)");
  if (e.ability === "glide" && e.fallReductionFeet === undefined) p.push("glide needs fallReductionFeet");
  if (e.ability === "glide" && e.leapUpFeet !== undefined) p.push("glide must not carry leapUpFeet");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateGlideTable(raw) {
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
export async function loadGlideTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-glide-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateGlideTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2316: skipping glide table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2316: glide table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadGlideTable` has resolved. */
export function getGlideTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setGlideTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry `item` matches, or null: an action item with the entry's name and text hash and the entry's cost (read from `system.actions.value`). */
export function glideEntryFor(item, table = getGlideTable()) {
  if (!item || item.type !== "action" || item.system?.actionType?.value !== "action") return null;
  const hash = descriptionHash(item.system?.description?.value);
  return (table ?? []).find((e) => e.name === item.name && e.descriptionHash === hash && e.cost === item.system?.actions?.value) ?? null;
}

const feet = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** The elevation after a Glide: `descend` feet closer to the ground, never below 0 (an unreadable elevation is the ground). */
export function glideElevation(elevation, descend = 5) {
  return Math.max(0, feet(elevation) - feet(descend));
}

/**
 * The elevations of one use of `entry` from `elevation`: a Flying Leap rises `leapUpFeet` first (`peak`), then the
 * Glide lowers it by `descendFeet` (`elevation`). Glide alone has no rise (`peak` is where it started).
 */
export function planGlide({ elevation, entry }) {
  const peak = feet(elevation) + feet(entry?.leapUpFeet);
  return { peak, elevation: glideElevation(peak, entry?.descendFeet) };
}

/** Whether `actor` cannot Glide: it is Immobilized, Grabbed or Restrained (plain array or a live Collection of conditions). */
export function glideBlocked(actor) {
  try {
    return troopConditions(actor).some((c) => GLIDE_BLOCKING_CONDITIONS.includes(c?.slug));
  } catch {
    return false;
  }
}

/**
 * The AI's offer rule (the spec's call): a forward cell toward the nearest foe is needed for both; Flying Leap
 * is for closing with a foe more than a Stride away, Glide is the cheap way to close and stay aloft.
 */
export function glideOffer({ ability, hasForwardCell, foeFeet, speedFeet }) {
  if (!hasForwardCell) return false;
  if (ability === "flyingLeap") return Number(foeFeet) > Number(speedFeet);
  return ability === "glide";
}

/**
 * Whether the recorded Glide (`{ round, turn }`, the actor flag `glidedTurn`) still counts at the end of a turn that
 * `round` is the combat's round for. Foundry's turn-end events fire after the combat has advanced, so the turn that
 * just ended is this round or the one before; anything older is a stale record (the hook was missed). An unreadable
 * round accepts any record; no record never counts.
 */
export function glideFlagValid(flag, round) {
  if (!isObj(flag) || !Number.isFinite(flag.round)) return false;
  const now = Number(round);
  if (!Number.isFinite(now)) return true;
  const age = now - flag.round;
  return age === 0 || age === 1;
}

/** Whether a Glide-dependent creature falls at the end of its turn: above the ground with no valid Glide record. */
export function mustFall({ elevation, flag, round }) {
  return feet(elevation) > 0 && !glideFlagValid(flag, round);
}

/** `actor`'s reviewed Glide, as `{ item, entry }`, or null (the Flying Leap item alone does not count). */
export function glideItemOf(actor, table = getGlideTable()) {
  const list = Array.isArray(actor?.itemTypes?.action) ? actor.itemTypes.action : Array.from(actor?.items ?? []);
  for (const item of list) {
    const entry = glideEntryFor(item, table);
    if (entry?.ability === "glide") return { item, entry };
  }
  return null;
}

/** The feet the creature's own Glide text takes off a fall (20 for a Desmohund), 0 without the reviewed Glide. */
export function glideFallReduction(actor, table = getGlideTable()) {
  try {
    return glideItemOf(actor, table)?.entry.fallReductionFeet ?? 0;
  } catch {
    return 0;
  }
}
