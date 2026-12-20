/**
 * #2379: NPC abilities whose Strike is followed by a save on a hit (Calculated Blow, Concussive Blow, Create Boulder, Shadowed Blade,
 * Stunning Strike) and the two abilities that trigger on the creature's own Strike hit (Frightful Strike, Exquisite Pain). The pure
 * part: the reviewed table (data/npc-strike-save-abilities.json) pinned per item by `descriptionHash`, its validator, loader and
 * matcher, and the offer helpers. No Foundry imports; the executor is npc-strike-save-execute.mjs. Shaped like npc-grab-save.mjs.
 *
 * Stunning Flurry and Aging Strikes live in the two-Strike table (npc-two-strike.mjs, #2272) and the charges are text-parsed
 * (npc-move-parse.mjs, #1345); neither is here.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { struckAndHitThisTurn } from "./creature-events.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const FAMILIES = Object.freeze(["strike", "trigger"]);
export const SAVE_TYPES = Object.freeze(["fortitude", "reflex", "will"]);
export const DEGREES = Object.freeze(["criticalSuccess", "success", "failure", "criticalFailure"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const SLUG = /^[a-z-]+$/;
/** #2758: how long a condition the user puts on ITSELF lasts (the acting creature's own next turn, from its own point of view). */
const SELF_DURATIONS = Object.freeze(["actorNextTurnStart", "actorNextTurnEnd"]);

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function degreeProblems(d, where) {
  const p = [];
  if (!isObj(d)) return [`${where} must be an object`];
  noExtra(d, ["none", "conditions", "immuneSeconds"], where, p);
  if (d.none !== undefined && d.none !== true) p.push(`${where}.none must be true when present`);
  if (d.conditions !== undefined && !Array.isArray(d.conditions)) p.push(`${where}.conditions must be an array`);
  for (const c of Array.isArray(d.conditions) ? d.conditions : []) {
    if (!isObj(c) || !SLUG.test(String(c.slug))) { p.push(`${where}.conditions needs a slug`); continue; }
    noExtra(c, ["slug", "value", "durationSeconds"], `${where}.conditions`, p);
    if (c.value !== undefined && !posInt(c.value)) p.push(`${where}.conditions value must be a positive integer`);
    if (c.durationSeconds !== undefined && !posInt(c.durationSeconds) && !["untilNextTurn", "actorNextTurnEnd"].includes(c.durationSeconds)) p.push(`${where}.conditions durationSeconds is not a duration`);
  }
  if (d.immuneSeconds !== undefined && !posInt(d.immuneSeconds)) p.push(`${where}.immuneSeconds must be a positive integer`);
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "family", "trigger", "limb", "meleeOnly", "requiresEarlierHit", "bonusDamage", "extraDamageDie", "selfConditions", "isolate", "reachFeet", "teleportAdjacent", "trailingFly", "save", "degrees", "reviewer", "fixture", "limitations"], "entry", p);
  if (!/^strike-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be strike-save|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!FAMILIES.includes(e.family)) p.push(`family must be one of ${FAMILIES.join("/")}`);
  if (e.family === "trigger" && e.trigger !== "ownStrikeHit") p.push("a trigger entry needs trigger ownStrikeHit");
  if (e.family === "strike" && e.trigger !== undefined) p.push("trigger is only for a trigger entry");
  if (e.limb !== undefined && !SLUG.test(String(e.limb))) p.push("limb must be a slug");
  if (e.meleeOnly !== undefined && e.meleeOnly !== true) p.push("meleeOnly must be true when present");
  if (e.meleeOnly && e.family !== "trigger") p.push("meleeOnly is only for a trigger entry");
  if (e.requiresEarlierHit !== undefined && e.requiresEarlierHit !== true) p.push("requiresEarlierHit must be true when present");
  if (e.requiresEarlierHit && e.family !== "strike") p.push("requiresEarlierHit is only for a strike entry");
  if (e.bonusDamage !== undefined) {
    const b = e.bonusDamage;
    if (!isObj(b) || !/^\d+d\d+$/.test(String(b.formula)) || !isStr(b.type)) p.push("bonusDamage must be { formula, type }");
    else noExtra(b, ["formula", "type"], "bonusDamage", p);
    if (e.family !== "strike") p.push("bonusDamage is only for a strike entry");
  }
  if (e.extraDamageDie !== undefined) {
    if (e.extraDamageDie !== true) p.push("extraDamageDie must be true when present");
    if (e.family !== "strike") p.push("extraDamageDie is only for a strike entry");
    if (e.bonusDamage !== undefined) p.push("extraDamageDie and bonusDamage are exclusive");
  }
  if (e.selfConditions !== undefined) {
    const list = e.selfConditions;
    if (e.family !== "strike") p.push("selfConditions is only for a strike entry");
    if (!Array.isArray(list) || !list.length) p.push("selfConditions must be a non-empty array");
    else {
      for (const c of list) {
        if (!isObj(c) || !SLUG.test(String(c.slug))) { p.push("selfConditions needs a slug"); continue; }
        noExtra(c, ["slug", "value", "durationSeconds"], "selfConditions", p);
        if (c.value !== undefined && !posInt(c.value)) p.push("selfConditions value must be a positive integer");
        if (!posInt(c.durationSeconds) && !SELF_DURATIONS.includes(c.durationSeconds)) p.push(`selfConditions durationSeconds must be a positive integer or one of ${SELF_DURATIONS.join("/")}`);
      }
    }
  }
  if (e.isolate !== undefined) {
    const i = e.isolate;
    if (!isObj(i) || !posInt(i.seconds)) p.push("isolate must be { seconds } with a positive integer");
    else noExtra(i, ["seconds"], "isolate", p);
    if (e.family !== "strike") p.push("isolate is only for a strike entry");
    if (isObj(e.save) && e.save.type !== "will") p.push("isolate needs a Will save");
  }
  if (e.reachFeet !== undefined) {
    if (!posInt(e.reachFeet)) p.push("reachFeet must be a positive integer");
    if (e.family !== "strike") p.push("reachFeet is only for a strike entry");
  }
  if (e.teleportAdjacent !== undefined) {
    if (e.teleportAdjacent !== true) p.push("teleportAdjacent must be true when present");
    if (e.family !== "strike") p.push("teleportAdjacent is only for a strike entry");
    if (e.reachFeet === undefined) p.push("teleportAdjacent needs reachFeet");
  }
  if (e.trailingFly !== undefined) {
    const f = e.trailingFly;
    if (!isObj(f) || !(typeof f.fraction === "number" && f.fraction > 0 && f.fraction <= 1)) p.push("trailingFly must be { fraction } in (0, 1]");
    else noExtra(f, ["fraction"], "trailingFly", p);
    if (e.family !== "strike") p.push("trailingFly is only for a strike entry");
  }
  const s = e.save;
  if (!isObj(s)) p.push("save must be { type, dc, traits }");
  else {
    noExtra(s, ["type", "dc", "traits"], "save", p);
    if (!SAVE_TYPES.includes(s.type)) p.push(`save.type must be one of ${SAVE_TYPES.join("/")}`);
    if (!posInt(s.dc)) p.push("save.dc must be a positive integer");
    if (!Array.isArray(s.traits) || !s.traits.every((t) => SLUG.test(String(t)))) p.push("save.traits must be an array of trait slugs");
  }
  if (!isObj(e.degrees)) p.push("degrees must be an object");
  else {
    noExtra(e.degrees, DEGREES, "degrees", p);
    for (const d of DEGREES) if (e.degrees[d] === undefined) p.push(`degrees.${d} required`);
    for (const d of DEGREES) if (e.degrees[d] !== undefined) p.push(...degreeProblems(e.degrees[d], `degrees.${d}`));
  }
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash || !Number.isInteger(f.cost) || f.cost < 0 || f.cost > 3) p.push("fixture must be { name, cost, descriptionHash } with the entry's own name and hash");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateStrikeSaveTable(raw) {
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
export async function loadStrikeSaveTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-strike-save-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateStrikeSaveTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2379: skipping strike-save table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2379: strike-save table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadStrikeSaveTable` has resolved. */
export function getStrikeSaveTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setStrikeSaveTable(entries) {
  TABLE_CACHE = entries;
}

const CHECK_RE = /@Check\[(fortitude|reflex|will)\|dc:(\d+)/;

/**
 * The entry whose name and description hash both match `item`, and whose save type and DC equal the numbers the item's own first
 * `@Check` enricher carries; null otherwise (a changed number drops the entry).
 */
export function strikeSaveEntryFor(item, table = getStrikeSaveTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const html = String(item.system?.description?.value ?? "");
  const hash = descriptionHash(html);
  const entry = table.find((e) => e.name === item.name && e.descriptionHash === hash);
  if (!entry) return null;
  const check = html.match(CHECK_RE);
  if (!check || check[1] !== entry.save.type || Number(check[2]) !== entry.save.dc) return null;
  return entry;
}

/** True when the creature's log holds a hit Strike on `targetId` this turn (Stunning Strike's Requirements). */
export function earlierHitOk(creatureLog, targetId) {
  return struckAndHitThisTurn(creatureLog, targetId);
}

const label = (slug) => slug.charAt(0).toUpperCase() + slug.slice(1);
const phrase = (c) => `${label(c.slug)}${c.value != null ? ` ${c.value}` : ""}`;

/** The one-line summary the reasoning model sees for an offered Strike-with-a-save ability. */
export function describeStrikeSave(entry, targetName) {
  const save = `${label(entry.save.type)} DC ${entry.save.dc}`;
  const fail = (entry.degrees.failure.conditions ?? []).map(phrase).join(", ") || "no effect";
  const crit = (entry.degrees.criticalFailure.conditions ?? []).map(phrase).join(", ");
  const worse = crit && crit !== fail ? ` (${crit} on a critical failure)` : "";
  const bonus = entry.bonusDamage ? ` and takes ${entry.bonusDamage.formula} ${entry.bonusDamage.type} damage extra` : "";
  const pull = entry.teleportAdjacent ? ", teleported beside it" : "";
  const die = entry.extraDamageDie ? " and one more damage die" : "";
  const first = entry.requiresEarlierHit ? " (needs a hit on it earlier this turn)" : "";
  return `${targetName}${first}: on a hit${bonus}${die}, a ${save} save or ${fail}${worse}${entry.isolate ? " (cut off from its allies)" : ""}${pull}`;
}
