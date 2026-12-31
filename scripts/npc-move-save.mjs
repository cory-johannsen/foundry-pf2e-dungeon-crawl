/**
 * #2380: NPC movement abilities whose Stride, Fly or Swim forces a save on the creatures it touches (Heavy Stride, Devour All,
 * Choking Swoop, Wailing Dive, Burning Rush, Rainbow Flight, Awful Approach, Captivating Dance, Whilring Slice, Ravenous Void,
 * Keelhaul, Flying Wheel). The pure part: the reviewed table (data/npc-move-save-abilities.json) pinned per item by
 * `descriptionHash`, its validator, loader and matcher, the parse-shaped move descriptor, and the four sets of affected creatures
 * (path, adjacent, seen, near, plus #3849's passby) built from the walked path. No Foundry imports; the Foundry-dependent checks (line of sight,
 * living, breathing) are injected. The executor is npc-move-save-execute.mjs. Shaped like npc-strike-save.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { affectedCreaturesAlongPath } from "./npc-move-parse.mjs";
import { sizeAtMost } from "./npc-trample.mjs";
import { cloakActive } from "./cloak-of-high-tide.mjs"; // #3849

const MODULE_ID = "pf2e-dungeon-crawl";

export const SETS = Object.freeze(["path", "adjacent", "seen", "near", "trample", "passby"]);
export const SAVE_TYPES = Object.freeze(["fortitude", "reflex", "will"]);
export const DEGREES = Object.freeze(["criticalSuccess", "success", "failure", "criticalFailure"]);
const MODES = ["land", "fly", "swim"];
const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const SLUG = /^[a-z-]+$/;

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
    if (c.durationSeconds !== undefined && !posInt(c.durationSeconds) && !["untilNextTurn", "actorNextTurnEnd"].includes(c.durationSeconds)) p.push(`${where}.conditions durationSeconds is not a number of seconds or a known marker`);
  }
  if (d.immuneSeconds !== undefined && !posInt(d.immuneSeconds)) p.push(`${where}.immuneSeconds must be a positive integer`);
  return p;
}

function moveProblems(m) {
  const p = [];
  if (!isObj(m)) return ["move must be an object"];
  noExtra(m, ["modes", "speedFactor", "repeat", "straightLine", "suppressReactions", "passThroughMaxSize", "overWaterOnly", "repeatWhen"], "move", p);
  if (!Array.isArray(m.modes) || !m.modes.length || !m.modes.every((x) => MODES.includes(x))) p.push(`move.modes must be a non-empty subset of ${MODES.join("/")}`);
  if (!(typeof m.speedFactor === "number" && m.speedFactor > 0)) p.push("move.speedFactor must be a positive number");
  if (!posInt(m.repeat)) p.push("move.repeat must be a positive integer");
  if (typeof m.straightLine !== "boolean") p.push("move.straightLine must be a boolean");
  if (typeof m.suppressReactions !== "boolean") p.push("move.suppressReactions must be a boolean");
  // #3849: a state-conditional count, read when the plan is built: `{ cloakActive: N }` is N Moves while the actor's Cloak of High Tide is active.
  if (m.repeatWhen !== undefined) {
    if (!isObj(m.repeatWhen) || !posInt(m.repeatWhen.cloakActive) || Object.keys(m.repeatWhen).length !== 1) p.push("move.repeatWhen must be { cloakActive: a positive integer }");
  }
  if (m.overWaterOnly !== undefined && typeof m.overWaterOnly !== "boolean") p.push("move.overWaterOnly must be a boolean (default false)"); // #3258
  if (m.passThroughMaxSize !== undefined && !SIZES.includes(m.passThroughMaxSize)) p.push(`move.passThroughMaxSize must be one of ${SIZES.join("/")}`);
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "set", "setParams", "requires", "move", "save", "degrees", "strikeDamage", "endStrike", "trample", "rechargeFormula", "gmNotes", "aiOffered", "reviewer", "fixture", "foesOnly", "damage"], "entry", p);
  if (!/^move-save\|[a-z0-9-]+\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be move-save|<ability>|<creature>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!Number.isInteger(e.cost) || e.cost < 1 || e.cost > 3) p.push("cost must be 1 to 3");
  if (!SETS.includes(e.set)) p.push(`set must be one of ${SETS.join("/")}`);
  if (e.set === "near" || e.set === "passby") {
    if (!isObj(e.setParams) || !posInt(e.setParams.feet)) p.push(`a ${e.set} entry needs setParams.feet`);
    else noExtra(e.setParams, ["feet"], "setParams", p);
  } else if (e.setParams !== undefined) p.push("setParams is only for a near or passby entry");
  if (e.foesOnly !== undefined && typeof e.foesOnly !== "boolean") p.push("foesOnly must be a boolean");
  // #3849: the ability's own damage line(s), rolled once and shared, each creature taking its basic-save share.
  if (e.damage !== undefined) {
    if (!Array.isArray(e.damage) || !e.damage.length) p.push("damage must be a non-empty array of { formula, type }");
    else {
      for (const part of e.damage) {
        if (!isObj(part) || !/^\d+d\d+(?:[+-]\d+)?$/.test(String(part.formula)) || !isStr(part.type) || !SLUG.test(part.type)) p.push("damage needs { formula (like 2d8), type (a slug) }");
        else noExtra(part, ["formula", "type"], "damage", p);
      }
    }
    if (e.strikeDamage !== undefined) p.push("damage is not for a strikeDamage entry");
    if (e.set === "trample") p.push("damage is not for a trample entry");
  }
  if (e.requires !== undefined && !["living", "breathing"].includes(e.requires)) p.push("requires must be living or breathing");
  p.push(...moveProblems(e.move));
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
  if (e.strikeDamage !== undefined) {
    if (!isObj(e.strikeDamage) || !SLUG.test(String(e.strikeDamage.limb))) p.push("strikeDamage must be { limb }");
    else noExtra(e.strikeDamage, ["limb"], "strikeDamage", p);
    if (e.set !== "path") p.push("strikeDamage is only for a path entry");
  }
  // #2809: an OPTIONAL Strike at the end of the movement ("the kongamato can make a beak Strike"): a string limb slug only.
  if (e.endStrike !== undefined) {
    if (!isObj(e.endStrike) || typeof e.endStrike.limb !== "string" || !SLUG.test(e.endStrike.limb)) p.push("endStrike must be { limb } (a slug)");
    else noExtra(e.endStrike, ["limb"], "endStrike", p);
  }
  if (e.set === "trample") {
    const t = e.trample;
    if (!isObj(t) || !SIZES.includes(t.maxSize) || !SLUG.test(String(t.limb)) || !MODES.includes(t.mode)) p.push("a trample entry needs trample { maxSize, limb, mode }");
    else noExtra(t, ["maxSize", "limb", "mode"], "trample", p);
  } else if (e.trample !== undefined) p.push("trample is only for a trample entry");
  if (e.rechargeFormula !== undefined && !/^\d+d\d+$/.test(String(e.rechargeFormula))) p.push("rechargeFormula must look like 1d4");
  if (e.gmNotes !== undefined && !(Array.isArray(e.gmNotes) && e.gmNotes.every(isStr))) p.push("gmNotes must be an array of non-empty strings");
  if (typeof e.aiOffered !== "boolean") p.push("aiOffered must be a boolean");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash || f.cost !== e.cost) p.push("fixture must be { name, cost, descriptionHash } copied from the entry");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateMoveSaveTable(raw) {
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
export async function loadMoveSaveTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-move-save-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateMoveSaveTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2380: skipping move-save table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2380: move-save table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadMoveSaveTable` has resolved. */
export function getMoveSaveTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setMoveSaveTable(entries) {
  TABLE_CACHE = entries;
}

const CHECK_RE = /@Check\[(fortitude|reflex|will)\|dc:(\d+)/;

/**
 * The entry whose name and description hash both match `item`, and whose save type and DC equal the numbers the item's own first
 * `@Check` enricher carries; null otherwise (a changed number drops the entry). Ability names are pinned as the pack spells them.
 */
export function moveSaveEntryFor(item, table = getMoveSaveTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const html = String(item.system?.description?.value ?? "");
  const hash = descriptionHash(html);
  const entry = table.find((e) => e.name === item.name && e.descriptionHash === hash);
  if (!entry) return null;
  const check = html.match(CHECK_RE);
  if (!check || check[1] !== entry.save.type || Number(check[2]) !== entry.save.dc) return null;
  return entry;
}

/**
 * A parse-shaped descriptor for a reviewed move-save row, the way `shieldWallDescriptor` is one: `{ cost, frequency,
 * rechargeFormula, mode: "auto", plan }`. A Stride/Fly/Swim row is a `kind: "move"` plan that carries the entry as
 * `plan.moveSave`; a Trample row is `kind: "trample"` (as `parseTrample` shapes it) at the entry's Speed mode. Null for a
 * non-action item, a drifted text, or no table. Sync: the table must be loaded.
 */
export function moveSaveDescriptor(combatant, item) {
  const entry = moveSaveEntryFor(item);
  if (!entry) return null;
  const actionType = item.system?.actionType?.value;
  if (actionType && actionType !== "action") return null;
  const base = {
    cost: Number(item.system?.actions?.value) || entry.cost,
    frequency: item.system?.frequency ?? null,
    rechargeFormula: entry.rechargeFormula ?? null,
    mode: "auto",
  };
  if (entry.set === "trample") {
    const t = entry.trample;
    return { ...base, plan: { kind: "trample", speedFactor: entry.move.speedFactor, maxSize: t.maxSize, limb: t.limb, save: entry.save.type, dc: entry.save.dc, suppressReactions: false, mode: t.mode, moveSave: { entry } } };
  }
  const m = entry.move;
  const repeat = m.repeatWhen && cloakActive(combatant?.actor) ? m.repeatWhen.cloakActive : m.repeat; // #3849: the cloak flips only at turn start, so this holds for the whole move
  return {
    ...base,
    plan: {
      kind: "move", modes: [...m.modes], speedFactor: m.speedFactor, repeat, fixedFeet: null, bonusFeet: 0, bonusType: null, straightLine: m.straightLine,
      elevationNote: null, strike: entry.endStrike ? { limbs: [entry.endStrike.limb], timing: "end", optional: true } : null, jump: false, suppressReactions: m.suppressReactions, // #2809: the optional end Strike
      charge: null, pushOnHit: null, pounceHidden: false, postMoveSave: null, pathDamage: null, grabOnHit: null, strideStrikes: null, postHitSave: null, demoralizeOnHit: null,
      strikeDamageBonus: null, passThroughEnemies: false, passThroughMaxSize: m.passThroughMaxSize ?? null, moveSave: { entry },
      ...(m.overWaterOnly === true ? { overWaterOnly: true } : {}), // #3258: absent, never false
    },
  };
}

// ---- the four sets of affected creatures -------------------------------------------------------------------------------------

const sizeOf = (c) => c?.actor?.system?.traits?.size?.value ?? "med";

/** Drops creatures the entry's `requires` rules out ("living" or "breathing"), through the injected predicates. */
function applyRequires(creatures, requires, opts) {
  if (requires === "breathing" && typeof opts.doesNotBreathe === "function") return creatures.filter((c) => !opts.doesNotBreathe(c.actor));
  if (requires === "living" && typeof opts.isLiving === "function") return creatures.filter((c) => opts.isLiving(c.actor));
  return creatures;
}

const walkable = (path) => (Array.isArray(path) ? path.filter((c) => Number.isFinite(c?.gx) && Number.isFinite(c?.gy)) : []);

/**
 * Creatures whose space the mover's footprint enters on the walk: every creature overlapped at any path cell after the start,
 * once each, in the order first entered. With `passThroughMaxSize`, a creature above that size blocks the way instead and is not
 * in the set. `opts`: `{ gridSize, gridDistanceFt, passThroughMaxSize, requires, doesNotBreathe, isLiving }`.
 */
export function pathSet(combat, mover, path, opts = {}) {
  const cells = walkable(path);
  if (!mover?.token || !cells.length) return [];
  const gridSize = opts.gridSize ?? combat?.scene?.grid?.size ?? 100;
  const ordered = [];
  const seen = new Set();
  // The start cell is not "entered": a creature sharing it is never in the set.
  for (const cell of cells.slice(1)) {
    for (const c of affectedCreaturesAlongPath(combat, mover, [cell], { feet: 0, gridSize })) {
      const key = c.segmentTokenId != null ? `${c.id}|${c.segmentTokenId}` : c.id; // #4432: each entered troop segment is its own entry
      if (seen.has(key)) continue;
      seen.add(key);
      ordered.push(c);
    }
  }
  const capped = opts.passThroughMaxSize ? ordered.filter((c) => sizeAtMost(sizeOf(c), opts.passThroughMaxSize)) : ordered;
  return applyRequires(capped, opts.requires, opts);
}

/** Creatures adjacent to the mover's footprint at ANY point of the walk, the start included. */
export function adjacentSet(combat, mover, path, opts = {}) {
  const cells = walkable(path);
  if (!mover?.token || !cells.length) return [];
  const gridSize = opts.gridSize ?? combat?.scene?.grid?.size ?? 100;
  return applyRequires(affectedCreaturesAlongPath(combat, mover, cells, { feet: "adjacent", gridSize }), opts.requires, opts);
}

/**
 * Creatures that can see the mover from ANY cell of the walk, through the injected `opts.hasLineOfSight(combat, token, token)`,
 * the mover token being placed on each cell by a copy `{ x, y, width, height }`. Fails closed with no helper.
 */
export function seenSet(combat, mover, path, opts = {}) {
  const cells = walkable(path);
  if (!mover?.token || !cells.length || typeof opts.hasLineOfSight !== "function") return [];
  const gridSize = opts.gridSize ?? combat?.scene?.grid?.size ?? 100;
  const candidates = applyRequires([...(combat?.combatants ?? [])].filter((c) => c && c.id !== mover.id && c.token && !c.isDefeated), opts.requires, opts);
  const out = [];
  for (const creature of candidates) {
    const sees = cells.some((cell) => opts.hasLineOfSight(combat, { x: cell.gx * gridSize, y: cell.gy * gridSize, width: mover.token.width ?? 1, height: mover.token.height ?? 1 }, creature.token));
    if (sees) out.push(creature);
  }
  return out;
}

/** #3849: every creature within `opts.feet` of the mover at ANY cell of the walk, the start included (PF2e RAW diagonals), once each. */
export function passbySet(combat, mover, path, opts = {}) {
  const cells = walkable(path);
  if (!mover?.token || !cells.length || !(opts.feet > 0)) return [];
  const gridSize = opts.gridSize ?? combat?.scene?.grid?.size ?? 100;
  const gridDistanceFt = opts.gridDistanceFt ?? 5;
  return applyRequires(affectedCreaturesAlongPath(combat, mover, cells, { feet: opts.feet, gridSize, gridDistanceFt }), opts.requires, opts);
}

/** Every creature within `opts.feet` of the mover at the LAST cell only (PF2e RAW diagonals, footprint to footprint). */
export function nearSet(combat, mover, path, opts = {}) {
  const cells = walkable(path);
  if (!mover?.token || !cells.length || !(opts.feet > 0)) return [];
  const gridSize = opts.gridSize ?? combat?.scene?.grid?.size ?? 100;
  const gridDistanceFt = opts.gridDistanceFt ?? 5;
  return applyRequires(affectedCreaturesAlongPath(combat, mover, [cells[cells.length - 1]], { feet: opts.feet, gridSize, gridDistanceFt }), opts.requires, opts);
}

/** #3849: `foesOnly` keeps the mover's opponents (`opts.opponentsOf(combat, mover)`); with no such helper it fails closed. */
function foesOnlyOf(entry, combat, mover, creatures, opts) {
  if (entry.foesOnly !== true) return creatures;
  const foes = typeof opts.opponentsOf === "function" ? new Set(Array.from(opts.opponentsOf(combat, mover) ?? []).map((c) => c.id)) : null;
  return foes ? creatures.filter((c) => foes.has(c.id)) : [];
}

/** The set of creatures `entry` affects on `path`: dispatches on `entry.set`. A Trample entry has no set here (Trample finds its own). */
export function setFor(entry, combat, mover, path, opts = {}) {
  if (!entry) return [];
  const o = { ...opts, requires: entry.requires, passThroughMaxSize: entry.move?.passThroughMaxSize, feet: entry.setParams?.feet };
  const sets = { path: pathSet, adjacent: adjacentSet, seen: seenSet, near: nearSet, passby: passbySet };
  const build = sets[entry.set];
  return build ? foesOnlyOf(entry, combat, mover, build(combat, mover, path, o), opts) : [];
}
