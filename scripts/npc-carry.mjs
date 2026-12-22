/**
 * #1385: carrying a grabbed creature. Today any NPC move releases the mover's
 * grab; about 45 compendium items (pf2e 8.7.2) instead let the grabber carry
 * the creature along -- Snatch/Carry (Fly at half Speed), Clutches (full),
 * Grabbing Trunk and Grasping Tail (Stride), Haul Away (Stride, Encumbered),
 * Predatory Grab and so on. This pure module holds the reviewed table's
 * validator and matcher, the per-move allowance (size, condition, mode, Fly
 * restriction, Speed fraction) and the adjacent-square search. The table is
 * data/npc-carry-abilities.json (schema in data/schema/); an entry is pinned
 * to the compendium text by `descriptionHash`, so a changed text disables
 * exactly that entry and the grab releases as it always did.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { sizeRank, actorSizeOf } from "./area-move.mjs";
import { predicateProblems } from "./creature-events.mjs"; // #1864

const MODULE_ID = "pf2e-dungeon-crawl";
import { troopConditions } from "./troop-segments.mjs"; // #3480

export const CARRY_MODES = Object.freeze(["fly", "stride", "swim"]);
export const CARRY_KINDS = Object.freeze(["passive", "action"]);
export const CARRY_CONDITIONS = Object.freeze(["grabbed", "restrained"]);
const SIZES = Object.freeze(["tiny", "small", "medium", "large", "huge", "gargantuan"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const modesOf = (entry) => (Array.isArray(entry.mode) ? entry.mode : [entry.mode]);

/** Validates one raw entry; returns a list of problems (empty when valid). */
function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  const modes = Array.isArray(e.mode) ? e.mode : [e.mode];
  if (!modes.length || !modes.every((m) => CARRY_MODES.includes(m))) p.push(`mode must be ${CARRY_MODES.join("/")} (or a list of them)`);
  if (!CARRY_KINDS.includes(e.kind)) p.push(`kind must be ${CARRY_KINDS.join("/")}`);
  if (!(typeof e.speedFraction === "number" && e.speedFraction > 0 && e.speedFraction <= 1)) p.push("speedFraction must be in (0, 1]");
  for (const key of ["maxSize", "encumberedAtSize", "fullSpeedMaxSize"]) {
    if (e[key] !== undefined && !SIZES.includes(e[key])) p.push(`${key} must be one of ${SIZES.join("/")}`);
  }
  if (e.flyOnlyIfCarriedCanFly !== undefined && typeof e.flyOnlyIfCarriedCanFly !== "boolean") p.push("flyOnlyIfCarriedCanFly must be a boolean");
  // #1864: a path-damage row that carries on failure (Shoving Shield Wall) carries creatures with no grab condition.
  // (A malformed pathDamage is reported by its own problem, not as a missing conditions list.)
  const grabless = (e.hoardDive !== undefined && e.conditions === undefined) // #2217: Treasure Dive moves no captive
    || (e.pathDamage !== undefined && e.conditions === undefined && !(isObj(e.pathDamage) && e.pathDamage.carryOnFailure === false));
  if (!grabless && (!Array.isArray(e.conditions) || !e.conditions.length || !e.conditions.every((c) => CARRY_CONDITIONS.includes(c)))) {
    p.push(`conditions must be a non-empty list of ${CARRY_CONDITIONS.join("/")}`);
  }
  if (e.requires !== undefined) p.push(...requiresProblems(e));
  if (e.dropAtEnd !== undefined) {
    if (typeof e.dropAtEnd !== "boolean") p.push("dropAtEnd must be a boolean");
    else if (!modes.includes("fly")) p.push("dropAtEnd is only valid on a row whose mode includes fly");
  }
  if (e.strikeOption !== undefined) p.push(...strikeOptionProblems(e));
  if (e.pathDamage !== undefined) p.push(...pathDamageProblems(e));
  if (e.hoardDive !== undefined) p.push(...hoardDiveProblems(e)); // #2217
  if (e.dragRider !== undefined) p.push(...dragRiderProblems(e.dragRider, e.kind));
  if (e.impale !== undefined) p.push(...impaleProblems(e));
  return p;
}

/** #1864: validates an action entry's `requires` (event-log predicates, all of which must hold). */
function requiresProblems(e) {
  if (e.kind !== "action") return ["requires is only valid on an action entry"];
  if (!Array.isArray(e.requires) || !e.requires.length) return ["requires must be a non-empty list of predicates"];
  return e.requires.flatMap((pred, i) => (pred?.type === "inMarker" ? inMarkerProblems(pred) : predicateProblems(pred)).map((m) => `requires[${i}]: ${m}`));
}

/** #2217: the own-state `inMarker` predicate (npc-own-state.mjs; evaluated by the carry gate): a kebab-case Scene marker slug, optionally `adjacent`. */
function inMarkerProblems(r) {
  const p = [];
  for (const k of Object.keys(r)) if (!["type", "slug", "adjacent"].includes(k)) p.push(`inMarker: unknown field ${JSON.stringify(k)}`);
  if (typeof r.slug !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(r.slug)) p.push("inMarker: slug must be kebab-case");
  if (r.adjacent !== undefined && typeof r.adjacent !== "boolean") p.push("inMarker: adjacent must be a boolean");
  return p;
}

/** #1864: validates an action entry's alternative Strike (Punishing Momentum's stinger, +2 circumstance). */
function strikeOptionProblems(e) {
  const o = e.strikeOption;
  if (e.kind !== "action") return ["strikeOption is only valid on an action entry"];
  if (!isObj(o)) return ["strikeOption must be an object"];
  const p = [];
  if (typeof o.limb !== "string" || !o.limb) p.push("strikeOption.limb required");
  if (!(Number.isInteger(o.circumstanceBonus) && o.circumstanceBonus > 0)) p.push("strikeOption.circumstanceBonus must be a positive integer");
  return p;
}

/** #1864: validates an action entry's `pathDamage` (Shoving Shield Wall: shared damage, a basic save, a tow on failure). */
function pathDamageProblems(e) {
  const o = e.pathDamage;
  if (e.kind !== "action") return ["pathDamage is only valid on an action entry"];
  if (!isObj(o)) return ["pathDamage must be an object"];
  const p = [];
  if (!/^\d+d\d+$/.test(String(o.formula))) p.push("pathDamage.formula must look like 5d6");
  if (typeof o.type !== "string" || !o.type) p.push("pathDamage.type required");
  if (!RIDER_SAVES.includes(o.save)) p.push(`pathDamage.save must be ${RIDER_SAVES.join("/")}`);
  if (!(Number.isInteger(o.dc) && o.dc > 0)) p.push("pathDamage.dc must be a positive integer");
  if (typeof o.carryOnFailure !== "boolean") p.push("pathDamage.carryOnFailure must be a boolean");
  return p;
}

// #2213: "athleticsCheck" is an action that converts a creature the actor already holds in a limb (Diabolic Impalement).
export const IMPALE_TRIGGERS = Object.freeze(["action", "strikeHit", "athleticsCheck"]);

/** #2213: the `{ dice: "7d10", type: "piercing" }` shape of an athleticsCheck row's `damage` and `endOfTurn`. */
function diceTypeProblems(label, v) {
  if (!isObj(v)) return [`${label} must be an object { dice, type }`];
  const p = [];
  if (!/^\d+d\d+$/.test(String(v.dice))) p.push(`${label}.dice must look like 7d10`);
  if (typeof v.type !== "string" || !v.type) p.push(`${label}.type required`);
  return p;
}

/** #2217: validates an action entry's `hoardDive` (Treasure Dive: a Stride through creatures, a save each, a push, a spell slot back). */
function hoardDiveProblems(e) {
  const o = e.hoardDive;
  if (e.kind !== "action") return ["hoardDive is only valid on an action entry"];
  if (!isObj(o)) return ["hoardDive must be an object"];
  const p = [];
  if (e.pathDamage !== undefined || e.impale !== undefined) p.push("hoardDive cannot be combined with pathDamage or impale");
  if (!RIDER_SAVES.includes(o.save)) p.push(`hoardDive.save must be ${RIDER_SAVES.join("/")}`);
  for (const key of ["dc", "pushFeet", "criticalPushFeet"]) {
    if (!(Number.isInteger(o[key]) && o[key] > 0)) p.push(`hoardDive.${key} must be a positive integer`);
  }
  return p;
}


/** #1863: validates an entry's `impale` block (Impaling Charge, Tail Impalement). */
function impaleProblems(e) {
  const r = e.impale;
  if (!isObj(r)) return ["impale must be an object"];
  const p = [];
  const positive = (v) => v === null || (Number.isInteger(v) && v > 0);
  if (!IMPALE_TRIGGERS.includes(r.trigger)) p.push(`impale.trigger must be ${IMPALE_TRIGGERS.join("/")}`);
  if (!positive(r.escapeDC)) p.push("impale.escapeDC must be null or a positive integer");
  if (!positive(r.criticalRestrainedRounds)) p.push("impale.criticalRestrainedRounds must be null or a positive integer");
  if (r.trigger === "action" && e.kind !== "action") p.push("impale.trigger action needs kind action");
  if (r.trigger === "strikeHit" && e.kind !== "passive") p.push("impale.trigger strikeHit needs kind passive");
  if (r.trigger === "athleticsCheck" && e.kind !== "action") p.push("impale.trigger athleticsCheck needs kind action");
  // #2213: the damage, the turn-end damage and the claw a held creature must be in belong to the athleticsCheck trigger only.
  if (r.trigger === "athleticsCheck") {
    p.push(...diceTypeProblems("impale.damage", r.damage), ...diceTypeProblems("impale.endOfTurn", r.endOfTurn));
    if (typeof r.limbPattern !== "string" || !r.limbPattern) p.push("impale.limbPattern required for an athleticsCheck trigger");
  } else {
    for (const key of ["damage", "endOfTurn", "limbPattern"]) if (r[key] !== undefined) p.push(`impale.${key} is only valid on an athleticsCheck trigger`);
  }
  if (r.trigger === "strikeHit") {
    if (typeof r.strikeLimb !== "string" || !r.strikeLimb) p.push("impale.strikeLimb required for a strikeHit trigger");
  } else if (r.strikeLimb !== undefined) p.push("impale.strikeLimb is only valid on a strikeHit trigger");
  if (r.immuneAtSizeOrLarger !== undefined) {
    if (r.trigger !== "strikeHit") p.push("impale.immuneAtSizeOrLarger is only valid on a strikeHit trigger");
    else if (!SIZES.includes(r.immuneAtSizeOrLarger)) p.push(`impale.immuneAtSizeOrLarger must be one of ${SIZES.join("/")}`);
  }
  if (!Array.isArray(e.conditions) || !e.conditions.includes("grabbed")) p.push("impale needs conditions to include grabbed");
  return p;
}

export const RIDER_SAVES = Object.freeze(["fortitude", "reflex", "will"]);

/** #1862: validates an action entry's damage-and-condition rider. */
function dragRiderProblems(r, kind) {
  if (kind !== "action") return ["dragRider is only valid on an action entry"];
  if (!isObj(r)) return ["dragRider must be an object"];
  const p = [];
  if (!/^\d+d\d+$/.test(String(r.dice))) p.push("dragRider.dice must look like 11d6");
  if (typeof r.type !== "string" || !r.type) p.push("dragRider.type required");
  if (!RIDER_SAVES.includes(r.save)) p.push(`dragRider.save must be ${RIDER_SAVES.join("/")}`);
  if (!(Number.isInteger(r.dc) && r.dc > 0)) p.push("dragRider.dc must be a positive integer");
  for (const key of ["onFailure", "onCriticalFailure"]) {
    const c = r[key];
    if (c === undefined) continue;
    if (!isObj(c) || typeof c.slug !== "string" || !c.slug || !(Number.isInteger(c.value) && c.value > 0)) {
      p.push(`dragRider.${key} must be { slug, value } with a positive integer value`);
    }
  }
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad entry is
 * dropped with a problem; the rest still load. Mirrors the JSON schema (Ajv
 * is not available in the browser). */
export function validateCarryTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const key = `${e.name}|${e.descriptionHash}`;
    if (seen.has(key)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(key);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no
 * entries (no carry, every grab releases as before); failures are not cached. */
export async function loadCarryTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-carry-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateCarryTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1385: skipping carry-table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1385: carry table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadCarryTable` has resolved. */
export function getCarryTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setCarryTable(entries) {
  TABLE_CACHE = entries;
}

/** The table entries whose item `actor` holds with a matching description hash. */
export function carryEntries(actor, table) {
  if (!actor || !Array.isArray(table) || !table.length) return [];
  const items = Array.from(actor.items ?? []);
  const found = [];
  for (const item of items) {
    const entries = table.filter((e) => e.name === item?.name);
    if (!entries.length) continue;
    const hash = descriptionHash(item?.system?.description?.value);
    for (const e of entries) if (e.descriptionHash === hash && !found.includes(e)) found.push(e);
  }
  return found;
}

const conditionSlugsOf = (actor) => new Set(troopConditions(actor).map((c) => c?.slug).filter(Boolean));
const hasFlySpeed = (actor) => Number(actor?.system?.movement?.speeds?.fly?.value ?? 0) > 0;

/** One entry's verdict for this captive and move: `{ carry, ... }`. */
function judge(entry, { targetActor, mode }) {
  if (!modesOf(entry).includes(mode)) return { carry: false, reason: `${entry.name} does not carry on a ${mode} move` };
  const held = conditionSlugsOf(targetActor);
  const heldGrab = CARRY_CONDITIONS.filter((c) => held.has(c));
  if (!heldGrab.length || heldGrab.some((c) => !entry.conditions.includes(c))) {
    return { carry: false, reason: `${entry.name} does not carry a creature in that grab condition` };
  }
  const needsSize = entry.maxSize !== undefined || entry.encumberedAtSize !== undefined || entry.fullSpeedMaxSize !== undefined;
  const size = actorSizeOf(targetActor);
  if (needsSize && size === null) return { carry: false, reason: `${entry.name}: the captive's size is unreadable` };
  const rank = size === null ? -1 : sizeRank(size);
  if (entry.maxSize !== undefined && rank > sizeRank(entry.maxSize)) {
    return { carry: false, reason: `${entry.name}: the captive's size is over ${entry.maxSize}` };
  }
  if (mode === "fly" && entry.flyOnlyIfCarriedCanFly && !hasFlySpeed(targetActor)) {
    return { carry: false, reason: `${entry.name}: cannot Fly with a captive that cannot Fly` };
  }
  const speedFraction = entry.fullSpeedMaxSize !== undefined && rank <= sizeRank(entry.fullSpeedMaxSize) ? 1 : entry.speedFraction;
  const encumbered = entry.encumberedAtSize !== undefined && rank >= sizeRank(entry.encumberedAtSize);
  return { carry: true, entry, speedFraction, encumbered };
}

/**
 * May `actor` keep its grab through a `mode` ("fly" | "stride" | "swim") move
 * and with what limits? `{ carry: true, entry, speedFraction, encumbered }` or
 * `{ carry: false, reason }`. Several matching entries: the most generous one
 * (highest `speedFraction`) wins. Never throws.
 */
export function carryAllowance({ actor, grabRecord, targetActor, mode, table, via = null } = {}) {
  try {
    if (!grabRecord) return { carry: false, reason: "no grab record" };
    if (!targetActor) return { carry: false, reason: "the grabbed creature is unreadable" };
    // #1863: an impale row carries only a creature actually impaled by it, never a plain grab.
    // #1864: a row gated by `requires` or ending the carry (`dropAtEnd`) belongs to its own action only: a plain move
    // never carries through it, so it counts only when that action's entry is passed as `via`.
    const entries = carryEntries(actor, table).filter((e) => !e.pathDamage && (!e.impale || grabRecord.impaled === true) && (!(e.requires || e.dropAtEnd) || e === via));
    if (!entries.length) return { carry: false, reason: "no matching carry ability" };
    const verdicts = entries.map((entry) => judge(entry, { targetActor, mode }));
    const yes = verdicts.filter((v) => v.carry).sort((a, b) => b.speedFraction - a.speedFraction);
    return yes[0] ?? verdicts[0];
  } catch (err) {
    return { carry: false, reason: `carry check failed: ${err?.message ?? err}` };
  }
}

/**
 * #1385: whether `actor` may not Fly at all while it holds a creature that
 * cannot Fly (Predatory Grab: "can't Fly while grabbing a creature unless that
 * creature can also Fly"). True only when every matching entry that lists Fly
 * carries the restriction and `targetActor` has no fly Speed; an actor with no
 * such entry is unrestricted. Never throws.
 */
export function carryForbidsFly({ actor, targetActor, table } = {}) {
  try {
    const flyEntries = carryEntries(actor, table).filter((e) => !e.pathDamage && modesOf(e).includes("fly"));
    if (!flyEntries.length || !targetActor) return false;
    return flyEntries.every((e) => e.flyOnlyIfCarriedCanFly === true) && !hasFlySpeed(targetActor);
  } catch {
    return false;
  }
}

/**
 * The open square for the carried token at the end of a carry move: a
 * top-left cell `{ gx, gy }` whose footprint (`carriedFootprint` `{ w, h }`)
 * touches the carrier's final footprint (`carrierFootprint` `{ gx, gy, w, h }`)
 * without overlapping it and that `isFree(cell, footprint)` accepts. Order:
 * nearest (Chebyshev) the carrier's own pre-move cell (`carrierCell`), then
 * the lowest `gy`, then `gx`. Null when none qualifies.
 */
export function carryDestination({ carrierCell, carrierFootprint, carriedFootprint, isFree } = {}) {
  if (!carrierCell || !carrierFootprint || !carriedFootprint || typeof isFree !== "function") return null;
  const { gx: cx, gy: cy, w, h } = carrierFootprint;
  const { w: cw, h: ch } = carriedFootprint;
  const candidates = [];
  for (let gy = cy - ch; gy <= cy + h; gy += 1) {
    for (let gx = cx - cw; gx <= cx + w; gx += 1) {
      const overlaps = gx < cx + w && gx + cw > cx && gy < cy + h && gy + ch > cy;
      if (overlaps) continue;
      candidates.push({ gx, gy, d: Math.max(Math.abs(gx - carrierCell.gx), Math.abs(gy - carrierCell.gy)) });
    }
  }
  candidates.sort((a, b) => a.d - b.d || a.gy - b.gy || a.gx - b.gx);
  for (const c of candidates) {
    const cell = { gx: c.gx, gy: c.gy };
    if (isFree(cell, { w: cw, h: ch })) return cell;
  }
  return null;
}
