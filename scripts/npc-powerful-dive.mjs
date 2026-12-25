/**
 * #2397: Powerful Dive (Wyvern, Bloom Wyvern, Bloodwing, Minognos-Ushad): "Flies up to their fly Speed and must both move
 * forward at least 20 feet and descend at least 10 feet. If they end the movement within melee reach of at least one enemy
 * their size or smaller, they can make a claw Strike against that enemy. If the claw hits, as a free action, the wyvern can
 * either automatically Grab the target or knock it Prone." The pure part: the reviewed table (data/npc-powerful-dive.json)
 * pinned per item by `descriptionHash`, its validator, loader and matcher, the parse-shaped move descriptor, the path and size
 * rules and the Grab-or-Prone choice. No Foundry imports. The grammar reads "descending at least 10 feet" only as a note, so
 * the rule and the claw Strike with its size filter are carried by the entry.
 *
 * Named limits (recorded in each entry's `reviewer`): the module has one fly height (FLY_ELEVATION_FT) and no planned-path
 * elevations, so the descent is read off the carrier's token elevation at the start minus the landing elevation (the
 * target's); and "forward" is read as net distance (the walk is at least 20 feet AND ends at least 20 feet from where it
 * started).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { sizeAtMost } from "./npc-trample.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posNum = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const HASH_RE = /^[0-9a-f]{14}$/;

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "move", "strike", "onHit", "reviewer", "approvedBy", "fixture"], "entry", p);
  if (!isStr(e.key)) p.push("key required");
  if (!isStr(e.name)) p.push("name required");
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  const m = e.move;
  if (!isObj(m) || m.mode !== "fly" || !posNum(m.forwardFeet) || !posNum(m.descendFeet)) p.push("move must be { mode: fly, forwardFeet, descendFeet }");
  else noExtra(m, ["mode", "forwardFeet", "descendFeet"], "move", p);
  const s = e.strike;
  if (!isObj(s) || !isStr(s.limb) || typeof s.sizeAtMostCarrier !== "boolean") p.push("strike must be { limb, sizeAtMostCarrier }");
  else noExtra(s, ["limb", "sizeAtMostCarrier"], "strike", p);
  const h = e.onHit;
  if (!isObj(h) || h.default !== "grab" || h.alternative !== "prone") p.push("onHit must be { default: grab, alternative: prone }");
  else noExtra(h, ["default", "alternative"], "onHit", p);
  if (!isStr(e.reviewer)) p.push("reviewer required");
  if (!isStr(e.approvedBy)) p.push("approvedBy required (the owner's approval comment)");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load.
 * Mirrors data/schema/npc-powerful-dive.schema.json. */
export function validateDiveTable(raw) {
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
export async function loadDiveTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-powerful-dive.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateDiveTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2397: skipping Powerful Dive table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2397: Powerful Dive table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadDiveTable` has resolved. */
export function getDiveTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setDiveTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`; null otherwise (a changed text drops it). */
export function diveEntryFor(item, table = getDiveTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(String(item.system?.description?.value ?? ""));
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/**
 * A parse-shaped move descriptor for a reviewed dive, the way `shieldWallDescriptor` is one: a 2-action Fly whose claw Strike
 * comes at the end of the movement, with `plan.dive` carrying the rules the planner and executor read. Null for no entry or a
 * non-action item (a reaction or free action is not this ability).
 */
export function diveDescriptor(entry, item) {
  if (!entry || !item) return null;
  const actionType = item.system?.actionType?.value;
  if (actionType && actionType !== "action") return null;
  return {
    cost: Number(item.system?.actions?.value) || 2,
    frequency: item.system?.frequency ?? null,
    rechargeFormula: null,
    mode: "auto",
    plan: {
      kind: "move", modes: [entry.move.mode], speedFactor: 1, repeat: 1, fixedFeet: null, bonusFeet: 0, bonusType: null, straightLine: false,
      elevationNote: null, strike: { limbs: [entry.strike.limb], timing: "end" }, jump: false, suppressReactions: false, charge: null, pushOnHit: null,
      pounceHidden: false, postMoveSave: null, pathDamage: null, grabOnHit: null, strideStrikes: null, postHitSave: null, demoralizeOnHit: null, strikeDamageBonus: null,
      dive: { forwardFeet: entry.move.forwardFeet, descendFeet: entry.move.descendFeet, sizeAtMostCarrier: entry.strike.sizeAtMostCarrier, onHit: { ...entry.onHit } },
    },
  };
}

/**
 * Whether a planned dive is legal: it moves forward at least `forwardFeet` (the walk is at least that long AND ends at least
 * that far from where it started: net distance) and descends at least `descendFeet` (the carrier's elevation at the start
 * minus the landing elevation, the target's). Every number must be readable; anything else fails closed.
 */
export function divePathLegal(path, { forwardFeet, descendFeet }) {
  if (!isObj(path)) return false;
  const { walkFeet, netFeet, startElevation, landingElevation } = path;
  const nums = [walkFeet, netFeet, startElevation, landingElevation];
  if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) return false;
  return walkFeet >= forwardFeet && netFeet >= forwardFeet && startElevation - landingElevation >= descendFeet;
}

/** "An enemy their size or smaller": the target's size is at most the carrier's, by the system's own size order. */
export function diveTargetLegal(carrierSize, targetSize) {
  return sizeAtMost(targetSize, carrierSize);
}

/** The free action after a claw hit: Grab (the default; it enables Punishing Momentum) unless the carrier has no Punishing
 * Momentum item or already holds the target, then Prone. #3734: "either Grab or Prone" is one effect per hit, so when the
 * claw's own Grab rider (attackEffects "grab") just took hold of a target the carrier did not hold before the Strike
 * (`grabbedByClaw`), that Grab is the effect taken: "claw-grab" (no second Grab, never Prone), whether or not the carrier has
 * Punishing Momentum. A target held before the dive keeps the Prone rule. */
export function chooseDiveFreeAction({ hasPunishingMomentum, targetAlreadyHeld, grabbedByClaw } = {}) {
  if (grabbedByClaw === true && targetAlreadyHeld !== true) return "claw-grab";
  return hasPunishingMomentum === true && targetAlreadyHeld !== true ? "grab" : "prone";
}

const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

/**
 * Why a planned dive is not legal, or null when it is: the target must be an enemy the carrier's size or smaller
 * (`dive-target`), and the planned walk must move forward and descend enough (`dive-path`). `start` and `steps` are grid cells
 * (`{ gx, gy }`) as the move planner returns them, `gridDistanceFt` the feet per square; the elevations are the live Token
 * documents' own `elevation` numbers (the carrier's now, the target's as the landing height). A walk of N squares is N times
 * `gridDistanceFt` (the module's own movement budget counts squares).
 */
export function divePlanProblem(dive, { carrierSize, targetSize, startElevation, landingElevation, start, steps, gridDistanceFt }) {
  if (dive?.sizeAtMostCarrier && !diveTargetLegal(carrierSize, targetSize)) return "dive-target";
  const end = steps?.length ? steps[steps.length - 1] : start;
  if (!start || !end || !Number.isFinite(gridDistanceFt)) return "dive-path";
  const path = {
    walkFeet: (steps?.length ?? 0) * gridDistanceFt,
    netFeet: cheb(start, end) * gridDistanceFt,
    startElevation: Number(startElevation),
    landingElevation: Number(landingElevation),
  };
  return divePathLegal(path, { forwardFeet: dive.forwardFeet, descendFeet: dive.descendFeet }) ? null : "dive-path";
}

const HIT = new Set(["success", "criticalSuccess"]);

/**
 * The free action after the dive's claw Strike: on a hit, Grab (default) or Prone through the injected effects; nothing on a
 * miss. `deps`: `hasPunishingMomentum`, `targetAlreadyHeld`, `grabbedByClaw` (booleans), `grab()` -> `{ grabbed, note }` and `prone()`. Never
 * throws: a failing effect leaves the dive's other results standing. Returns `{ action, grabbedIds, note }`; `grabbedIds` names
 * the target only when the Grab actually took hold.
 */
export async function applyDiveOnHit(target, outcome, dive, deps) {
  const none = { action: null, grabbedIds: [], note: null };
  if (!HIT.has(outcome) || !target) return none;
  const action = chooseDiveFreeAction({ hasPunishingMomentum: deps.hasPunishingMomentum, targetAlreadyHeld: deps.targetAlreadyHeld, grabbedByClaw: deps.grabbedByClaw });
  const name = target.name ?? "target";
  if (action === "claw-grab") return { action, grabbedIds: [target.id], note: `Powerful Dive: ${name} is already Grabbed by the claw` };
  try {
    if (action === "grab") {
      const grab = await deps.grab();
      if (!grab?.grabbed) return { ...none, action: "grab", note: grab?.note ?? null };
      return { action: "grab", grabbedIds: [target.id], note: `Powerful Dive: ${grab.note ?? `${name} is Grabbed`}` };
    }
    await deps.prone();
    return { action: "prone", grabbedIds: [], note: `Powerful Dive: ${name} is knocked Prone` };
  } catch (err) {
    console.error(`${MODULE_ID} | #2397: the dive's free ${action} failed:`, err?.message ?? err);
    return { ...none, action, note: "the dive's free action failed" };
  }
}

/** The carrier lands at the target's height once the dive's movement ends (the single fly height: a dive descends it). Writes
 * nothing when it is already there; a failed write is logged and the dive goes on. */
export async function landDiver(token, targetToken) {
  const wanted = Number(targetToken?.elevation) || 0;
  if (!token || (Number(token.elevation) || 0) === wanted) return;
  try {
    await token.update({ elevation: wanted });
  } catch (err) {
    console.error(`${MODULE_ID} | #2397: landing the diver failed:`, err?.message ?? err);
  }
}
