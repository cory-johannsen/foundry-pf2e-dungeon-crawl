/**
 * #2799: Swarming Bites, the swarms' area bite against EVERY enemy in the swarm's own space: "Each enemy in the swarm's space takes 7d8 piercing
 * damage (basic Reflex save, DC 40, area-effect) and is exposed to mandragora swarm venom. A successful save negates the poison exposure." (the
 * Mandragora Swarm) and "... takes (2d4+7) piercing damage and must attempt a basic Reflex save (DC 22, area-effect). A creature that fails its save
 * is exposed to flea fever." (the Flea Swarm). The text has no @Template, so it was neither a save ability nor a breath weapon and was never offered.
 *
 * The reviewed table (data/npc-swarming-bites.json, schema in data/schema/) carries each row's damage, save, exposure (the affliction of
 * data/npc-afflictions.json and the save degrees that expose) and an optional follow-up (the Mandragora Swarm's Blood Drain, a `bloodDrain` entry of the
 * grab-save table whose requirement is this action), each row pinned to its pf2e item by `descriptionHash`, the carrier's name and the item's own
 * numbers; a changed text drops only its row (the npc-cost-scaled-area-save.mjs pattern).
 *
 * "The swarm's space" is the squares the swarm's token covers: an enemy whose token shares any of them is in it (a swarm may share a square; no line of
 * sight is needed). The damage is rolled once, each enemy rolls its own basic save, the exposure follows the row's degrees, and the creatures that
 * really lost Hit Points to it (not a critical success, damage dealt above 0) are returned in `damagedIds` for the creature event log: Suck Blood's
 * requirement ("its last action was Swarming Bites and it dealt damage") and Blood Drain's trigger read it. The module's combat machinery comes in
 * through `deps` (dungeon-combat.mjs builds them), so this file imports no combat module.
 *
 * `deps`: opponents(combat, combatant) -> combatants hostile to it; rollSave(combatant, target, item, descriptor) -> outcome | null (the NPC-ability save
 * funnel); applyBasicSaveDamage(roll, outcome, target, attacker); afflictions(combat) -> the affliction deps (dungeon-combat.mjs `afflictionDeps`);
 * applyBloodDrain(followUp, victim) -> { performed, text?, tone?, gmNote? } (runs the follow-up item's reviewed entry on one drained enemy).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { footprintGapSquares, REACH_EPSILON, actionItemSlug, FEAT_TURN_GATING_TRAITS, writeLargerTempHp } from "./combat-primitives.mjs";
import { applyExposure } from "./afflictions.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import { grabSaveEntryFor, loadGrabSaveTable } from "./npc-grab-save.mjs";
import { troopHasCondition, segmentViews, segmentLabel } from "./troop-segments.mjs"; // #3480; #4393
import { addPersistentDamage } from "./hazard-routine-save.mjs"; // #2993: persistent damage (the #3652 writer)
import { scaledPersistentFormula, persistentScale } from "./npc-basic-burst.mjs"; // #2993: the basic-save multiplier of a persistent line
import { applyUntilHealed, untilHealedSource } from "./until-healed.mjs"; // #2993: a condition that lasts until the creature is healed (#2367)

const MODULE_ID = "pf2e-dungeon-crawl";
export const SWARMING_BITES_FAMILY = "swarmingBites";
const SAVES = Object.freeze(["reflex", "fortitude", "will"]);
const EXPOSURE_DEGREES = Object.freeze(["criticalSuccess", "success", "failure", "criticalFailure"]); // #2993: a text that attaches the exposure to the bite, not to the save, exposes at every degree
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const FORMULA_RE = /^(?:\d+d\d+(?:[+-]\d+)?|\d+)$/; // #2993: "2d4+7", "1d4-1" (Weak Spider) or a flat "1" (the Bloodseeker's bleed)
const DEGREE_KEYS = Object.freeze(["success", "failure", "criticalFailure"]); // #2993: a critical success never has a result
const AUDIENCES = Object.freeze(["enemies", "all"]);
const TYPE_RE = /^[a-z]+(-[a-z]+)*$/;
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nameOf = (c) => `${segmentLabel(c)}${c?.name ?? c?.actor?.name ?? c?.id ?? "a creature"}`; // #4393: a troop segment view reads "segment i of n: "
const SAVE_LABEL = Object.freeze({ reflex: "Reflex", fortitude: "Fortitude", will: "Will" });

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

/** #2993: `damage` is one { formula, type } (the original shape) or a non-empty list of { formula, type, persistent? } whose FIRST entry is the immediate damage the basic save scales. */
function damageProblems(d, p) {
  const one = (x, where, allowPersistent) => {
    if (!isObj(x) || typeof x.type !== "string" || !FORMULA_RE.test(String(x.formula)) || !TYPE_RE.test(x.type)) return p.push(`${where} must be { formula, type }`);
    noExtra(x, allowPersistent ? ["formula", "type", "persistent"] : ["formula", "type"], where, p);
    if (x.persistent !== undefined && typeof x.persistent !== "boolean") p.push(`${where}.persistent must be a boolean`);
  };
  if (!Array.isArray(d)) return one(d, "damage", false);
  if (!d.length) return p.push("damage list must not be empty");
  d.forEach((x, i) => one(x, `damage[${i}]`, true));
  if (isObj(d[0]) && d[0].persistent === true) p.push("damage[0] must not be persistent (it is the immediate damage the basic save scales)");
}

/** #2993: `degrees` maps a save degree (success/failure/criticalFailure; a critical success has no result) to { conditions?, persistent?, damage? } (at least one). */
function degreesProblems(dg, p) {
  if (!isObj(dg) || !Object.keys(dg).length) return p.push("degrees must be a non-empty object");
  noExtra(dg, DEGREE_KEYS, "degrees", p);
  for (const key of DEGREE_KEYS) {
    const r = dg[key];
    if (r === undefined) continue;
    const where = `degrees.${key}`;
    if (!isObj(r) || !(r.conditions !== undefined || r.persistent !== undefined || r.damage !== undefined)) { p.push(`${where} must carry conditions, persistent and/or damage`); continue; }
    noExtra(r, ["conditions", "persistent", "damage"], where, p);
    if (r.damage !== undefined) { // #2993: immediate damage the text gives only for this degree (Fen Mosquito's 1d4 bleed), applied as written
      if (!isObj(r.damage) || typeof r.damage.type !== "string" || !FORMULA_RE.test(String(r.damage.formula)) || !TYPE_RE.test(r.damage.type)) p.push(`${where}.damage must be { formula, type }`);
      else noExtra(r.damage, ["formula", "type"], `${where}.damage`, p);
    }
    if (r.conditions !== undefined) {
      if (!Array.isArray(r.conditions) || !r.conditions.length) p.push(`${where}.conditions must be a non-empty list`);
      else r.conditions.forEach((c, i) => {
        const w = `${where}.conditions[${i}]`;
        if (!isObj(c) || typeof c.slug !== "string" || !TYPE_RE.test(c.slug)) return p.push(`${w} must be { slug, value?, durationSeconds?, untilHealed? }`);
        noExtra(c, ["slug", "value", "durationSeconds", "untilHealed"], w, p);
        if (c.value !== undefined && !posInt(c.value)) p.push(`${w}.value must be a positive integer`);
        if (c.durationSeconds !== undefined && !posInt(c.durationSeconds)) p.push(`${w}.durationSeconds must be a positive integer`);
        if (c.untilHealed !== undefined && typeof c.untilHealed !== "boolean") p.push(`${w}.untilHealed must be a boolean`);
        if (c.untilHealed === true && (!posInt(c.value) || c.durationSeconds !== undefined)) p.push(`${w}: untilHealed needs a value and no durationSeconds`);
      });
    }
    if (r.persistent !== undefined) {
      if (!isObj(r.persistent) || typeof r.persistent.type !== "string" || !FORMULA_RE.test(String(r.persistent.formula)) || !TYPE_RE.test(r.persistent.type)) p.push(`${where}.persistent must be { formula, type }`);
      else noExtra(r.persistent, ["formula", "type"], `${where}.persistent`, p);
    }
  }
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "heldBy", "damage", "save", "exposure", "followUp", "limitations", "reviewer", "fixture", "audience", "degrees", "tempHpFromDamage", "gmNote"], "entry", p);
  if (!/^swarming-bites\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be swarming-bites|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be an integer 1-3");
  if (!Array.isArray(e.heldBy) || !e.heldBy.length || !e.heldBy.every(isStr)) p.push("heldBy must be a non-empty list of creature names");
  damageProblems(e.damage, p);
  if (!isObj(e.save) || !SAVES.includes(e.save.type) || !posInt(e.save.dc)) p.push("save must be { type: reflex/fortitude/will, dc }");
  else noExtra(e.save, ["type", "dc"], "save", p);
  const x = e.exposure;
  if (x !== undefined) { // #2993: optional (most swarms bite without an affliction)
    if (!isObj(x)) p.push("exposure must be { affliction, on }");
    else {
      noExtra(x, ["affliction", "on"], "exposure", p);
      if (!/^[a-z0-9][a-z0-9-]*$/.test(String(x.affliction))) p.push("exposure.affliction must be an affliction slug");
      if (!Array.isArray(x.on) || !x.on.length || !x.on.every((d) => EXPOSURE_DEGREES.includes(d)) || new Set(x.on).size !== x.on.length) p.push(`exposure.on must be a non-empty list of distinct ${EXPOSURE_DEGREES.join("/")}`);
    }
  }
  if (e.audience !== undefined && !AUDIENCES.includes(e.audience)) p.push(`audience must be ${AUDIENCES.join(" or ")}`);
  if (e.degrees !== undefined) degreesProblems(e.degrees, p);
  if (e.tempHpFromDamage !== undefined && typeof e.tempHpFromDamage !== "boolean") p.push("tempHpFromDamage must be a boolean");
  if (e.gmNote !== undefined && !isStr(e.gmNote)) p.push("gmNote must be a non-empty string");
  if (e.followUp !== undefined) {
    if (!isObj(e.followUp) || !isStr(e.followUp.name) || !/^[0-9a-f]{14}$/.test(String(e.followUp.descriptionHash))) p.push("followUp must be { name, descriptionHash }");
    else noExtra(e.followUp, ["name", "descriptionHash"], "followUp", p);
  }
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateSwarmingBitesTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (nothing is offered); failures are not cached. */
export async function loadSwarmingBitesTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-swarming-bites.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateSwarmingBitesTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2799: skipping swarming-bites ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2799: swarming-bites table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadSwarmingBitesTable` has resolved. */
export function getSwarmingBitesTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setSwarmingBitesTable(entries) {
  TABLE_CACHE = entries;
}

const DAMAGE_ENRICHER_RE = /@Damage\[\(?(\d+d\d+(?:[+-]\d+)?|\d+)\)?\[([a-z]+)\]/;
const DAMAGE_TERM_RE = /\(?(\d+d\d+(?:[+-]\d+)?|\d+)\)?\[([a-z-]+(?:,[a-z-]+)*)\]/g;
const CHECK_RE = /@Check\[([a-z]+)\|dc:(\d+)\|basic/;

/**
 * The row whose name and description hash match `item`, whose `heldBy` names `actor`, and whose damage formula/type and basic-save type/DC are the
 * numbers the item's own `@Damage` and `@Check` enrichers carry; null otherwise (a changed number or text drops the row).
 */
export function swarmingBitesEntryFor(actor, item, table = getSwarmingBitesTable()) {
  if (!actor || !item || !Array.isArray(table) || !table.length) return null;
  const html = String(item.system?.description?.value ?? "");
  const hash = descriptionHash(html);
  const entry = table.find((e) => e.name === item.name && e.descriptionHash === hash && e.heldBy.includes(actor.name));
  if (!entry) return null;
  const dmg = html.match(DAMAGE_ENRICHER_RE);
  const check = html.match(CHECK_RE);
  const [first, ...more] = damageListOf(entry);
  if (!dmg || dmg[1] !== first.formula || dmg[2] !== first.type) return null;
  if (!check || check[1] !== entry.save.type || Number(check[2]) !== entry.save.dc) return null;
  // #2993: every further damage entry and every per-degree persistent result must be a term of one of the item's own @Damage enrichers
  const wanted = [...more, ...Object.values(entry.degrees ?? {}).flatMap((r) => [r.persistent && { ...r.persistent, persistent: true }, r.damage].filter(Boolean))];
  if (wanted.length) {
    const terms = itemDamageTerms(html);
    if (!wanted.every((w) => terms.some((t) => t.formula === w.formula && t.type === w.type && t.persistent === (w.persistent === true)))) return null;
  }
  return entry;
}

/** #2993: the row's damage as a list (the original single { formula, type } is a list of one). */
export const damageListOf = (entry) => (Array.isArray(entry.damage) ? entry.damage : [entry.damage]);

/** #2993: every damage term of every @Damage enricher in `html`: `{ formula, type, persistent }` (`1d4[persistent,acid]` is persistent acid). */
function itemDamageTerms(html) {
  const out = [];
  const text = String(html);
  for (let at = text.indexOf("@Damage["); at !== -1; at = text.indexOf("@Damage[", at + 1)) {
    let depth = 0;
    let end = at + "@Damage".length;
    for (; end < text.length; end++) {
      if (text[end] === "[") depth++;
      else if (text[end] === "]" && --depth === 0) break;
    }
    const body = text.slice(at + "@Damage[".length, end).split("|")[0];
    for (const m of body.matchAll(DAMAGE_TERM_RE)) {
      const kinds = m[2].split(",");
      out.push({ formula: m[1], type: kinds.find((k) => k !== "persistent") ?? kinds[0], persistent: kinds.includes("persistent") });
    }
  }
  return out;
}

/** The one-line description the reasoning model sees: the creatures in the space, the save, the damage, the exposure and the follow-up. */
export function describeSwarmingBitesOffer(entry, names = []) {
  const everyone = entry.audience === "all"; // #2993: "each creature" hits an ally in the space too
  const noun = everyone ? "creature" : "enemy";
  const who = names.length ? `${names.length} ${names.length === 1 ? noun : everyone ? "creatures" : "enemies"} in its space (${names.join(", ")})` : `each ${noun} in its space`;
  const dmg = damageListOf(entry).map((d) => `${d.formula} ${d.persistent ? `persistent ${d.type}` : d.type}`).join(" + ");
  let tail = "";
  if (entry.exposure) {
    const every = EXPOSURE_DEGREES.every((d) => entry.exposure.on.includes(d)); // #2993: the exposure is not tied to the save
    const failing = every ? "any save result" : entry.exposure.on.includes("criticalFailure") ? "a failure or critical failure" : "a failure";
    const affliction = entry.exposure.affliction.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
    tail = `; ${failing} also exposes it to ${affliction}`;
  }
  const drain = entry.followUp ? `; ${entry.followUp.name} then follows for each enemy that takes damage` : "";
  return `${entry.name}: each of ${who} makes a basic ${SAVE_LABEL[entry.save.type] ?? entry.save.type} save (DC ${entry.save.dc}) against ${dmg} damage${tail}${drain}`;
}

/**
 * #4393: the creatures of `pool` that share a square with the swarm's token, a troop as ONE view per segment token that does ("make any checks or saves separately for each segment"):
 * a creature with one token is itself, so the list a non-troop gets is what it always was.
 */
function inSpaceSegments(pool, combatant, gridSize) {
  return Array.from(pool ?? []).filter((c) => c?.actor && c.token && !c.isDefeated && c.id !== combatant.id).flatMap((c) => segmentViews(c).filter((v) => {
    const { dx, dy } = footprintGapSquares(combatant.token, v.token, gridSize);
    return dx <= REACH_EPSILON && dy <= REACH_EPSILON;
  }));
}

/**
 * The living enemies in the swarm's own space: opponents with an actor and a token, not defeated, whose token shares at least one square with the
 * swarm's token (no line of sight: the creature is in the swarm's space). Allies and defeated creatures never count. A missing or throwing reader
 * is no enemies.
 */
export function enemiesInOwnSpace(combat, combatant, deps) {
  try {
    if (!combatant?.token || typeof deps?.opponents !== "function") return [];
    const gridSize = combat?.scene?.grid?.size ?? 100;
    return inSpaceSegments(deps.opponents(combat, combatant), combatant, gridSize);
  } catch (err) {
    console.error(`${MODULE_ID} | #2799: reading the creatures in the swarm's space failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * #2993: who a row bites: its enemies in the space, or (`audience: "all"`, "each creature") every living creature whose token shares a square with the swarm's,
 * allies included. The swarm never bites itself. A missing or throwing reader is no creatures.
 */
export function creaturesInOwnSpace(combat, combatant, deps, audience = "enemies") {
  if (audience !== "all") return enemiesInOwnSpace(combat, combatant, deps);
  try {
    if (!combatant?.token) return [];
    const gridSize = combat?.scene?.grid?.size ?? 100;
    return inSpaceSegments(Array.from(combat?.combatants ?? []), combatant, gridSize);
  } catch (err) {
    console.error(`${MODULE_ID} | #2993: reading the creatures in the swarm's space failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * The vocabulary entries for `item` when it is a reviewed Swarming Bites row, else null (the caller treats the item as any other). `[]` when it is
 * reviewed but not offered now (no action left, no enemy in the space); a drifted text is simply not a row and never reaches here.
 */
export async function swarmingBitesEntries(combat, combatant, item, actionsRemaining, deps) {
  const entry = swarmingBitesEntryFor(combatant?.actor, item, await loadSwarmingBitesTable());
  if (!entry) return null;
  if (!(actionsRemaining >= entry.cost)) return [];
  const enemies = enemiesInOwnSpace(combat, combatant, deps);
  if (!enemies.length) return [];
  const bitten = entry.audience === "all" ? creaturesInOwnSpace(combat, combatant, deps, "all") : enemies; // #2993: an "each creature" row also names its allies
  return [{
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: SWARMING_BITES_FAMILY, cost: entry.cost, traits: (item.system?.traits?.value ?? []).filter((t) => FEAT_TURN_GATING_TRAITS.includes(t)),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
    targetId: null, affectedIds: bitten.map((c) => c.id),
    summary: describeSwarmingBitesOffer(entry, bitten.map(nameOf)),
  }];
}

/** `hp.value + hp.temp`, the pool applyDamage lowers (temporary HP first), or null when unreadable. */
function hitPointsOf(actor) {
  const hp = actor?.system?.attributes?.hp;
  if (!hp || !Number.isFinite(Number(hp.value))) return null;
  return Number(hp.value) + (Number(hp.temp) || 0);
}

/**
 * The Blood Drain item and reviewed entry the row's follow-up names, found on the swarm: the item by name and hash, its entry through the grab-save
 * table's own matcher (so the item's text, DC and damage are re-checked). `{ item, entry }` or null.
 */
export function followUpFor(combatant, followUp, grabTable) {
  if (!followUp) return null;
  for (const item of Array.from(combatant?.actor?.items ?? [])) {
    if (item?.name !== followUp.name || descriptionHash(item?.system?.description?.value) !== followUp.descriptionHash) continue;
    const entry = grabSaveEntryFor(item, grabTable);
    if (entry) return { item, entry };
  }
  return null;
}

/**
 * Runs the follow-up on one drained enemy through `apply(item, entry)` (the grab-save apply of dungeon-combat.mjs, bound to the swarm and the enemy).
 * Posts the follow-up's usage card once per drained enemy. Never throws: `{ performed: false }` when the item is gone or its text drifted.
 */
export async function runFollowUp(combatant, followUp, victim, apply) {
  const found = followUpFor(combatant, followUp, await loadGrabSaveTable());
  if (!found) return { performed: false, gmNote: `${followUp?.name ?? "The follow-up"} could not be run (its item is missing or its text changed); resolve it for ${nameOf(victim)} by hand.` };
  try {
    await found.item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2799: posting ${found.item.name} failed:`, err?.message ?? err);
  }
  return apply(found.item, found.entry);
}

/**
 * #3249: whether a victim at 0 HP is dead (so nothing more can be done to it) rather than alive and dying. An NPC at 0 HP is defeated
 * (applyDefeatIfReducedToZero toggles `isDefeated` for it). A player character goes dying instead: its combatant is normally not flagged
 * defeated, and one that is flagged but still dying is alive, so a character is dead only with pf2e's `dead` status (a live Set of slugs
 * on `actor.statuses`) or the `dead` condition. A dying character is exposed and Blood Drained like any living creature.
 */
export function isDeadVictim(victim) {
  const actor = victim?.actor;
  if (actor?.type !== "character") return victim?.isDefeated === true;
  try {
    if (actor.statuses?.has?.("dead")) return true;
    return troopHasCondition(actor, "dead");
  } catch {
    return false;
  }
}

const immuneToType = (actor, type) => {
  try {
    return Array.from(actor?.system?.attributes?.immunities ?? []).some((i) => (i?.type ?? i) === type);
  } catch {
    return false;
  }
};
const conditionLabel = (c) => (c.value != null ? `${c.slug} ${c.value}` : c.slug);

/**
 * #2993: what one creature takes beyond the damage and the exposure. (1) The row's persistent damage entries inside the basic save, scaled by the save
 * (critical failure x2, success half, critical success none: the system's own basic-save result, as #3652). (2) The row's result for this exact degree
 * (`degrees.<outcome>`): its conditions through `deps.applyDegree` (the NPC-ability degree applier: immunity and durations), the untilHealed ones (#2367) only
 * for a creature that really lost Hit Points, and its persistent damage AS WRITTEN (it is a rider the text names for that degree, not part of the basic-save
 * damage). A dead creature gets nothing (a GM note); one failing step is a note and never stops the next. Returns the text to append ("; ..." or "").
 */
async function applyDegreeResults({ combat, combatant, item, victim, outcome, entry, damaged, damageList, deps, notes }) {
  const who = nameOf(victim);
  const parts = [];
  const persistent = [];
  for (const d of damageList.filter((x) => x.persistent)) {
    const formula = scaledPersistentFormula(d.formula, persistentScale(outcome));
    if (formula) persistent.push({ formula, type: d.type });
  }
  const result = entry.degrees?.[outcome];
  if (result?.persistent) persistent.push({ ...result.persistent });
  const extra = result?.damage ?? null; // #2993: immediate damage the text gives for this degree only
  const timed = (result?.conditions ?? []).filter((c) => !c.untilHealed);
  const healing = (result?.conditions ?? []).filter((c) => c.untilHealed && damaged);
  if (!persistent.length && !timed.length && !healing.length && !extra) return "";
  if (isDeadVictim(victim)) {
    notes.push(`${who} was reduced to 0 HP by ${item.name}; if it is still alive, apply ${[...(extra ? [`${extra.formula} ${extra.type}`] : []), ...persistent.map((p) => `${p.formula} persistent ${p.type}`), ...[...timed, ...healing].map(conditionLabel)].join(", ")} by hand.`);
    return "";
  }
  if (extra) {
    try {
      const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
      if (!DamageRollClass) throw new Error("no damage roll class");
      const roll = new DamageRollClass(`(${extra.formula})[${extra.type}]`);
      await roll.evaluate();
      await deps.applyBasicSaveDamage(roll, "failure", victim, combatant, { rollOptions: [] }); // not-area: a degree's own extra damage (Fen Mosquito, Skin Beetle) is a separate @Damage with no options:area-damage in its text; "failure" = the full roll once, it is not part of the basic save
      parts.push(`${extra.formula} ${extra.type}`);
    } catch (err) {
      console.error(`${MODULE_ID} | #2993: ${item.name}'s ${extra.type} damage to ${who} failed:`, err?.message ?? err);
      notes.push(`${who}: ${extra.formula} ${extra.type} from ${item.name} could not be applied; apply it by hand`);
    }
  }
  if (timed.length) {
    try {
      if (typeof deps.applyDegree !== "function") throw new Error("no condition applier");
      const said = await deps.applyDegree(combat, combatant, item, victim, { conditions: timed.map((c) => ({ slug: c.slug, ...(c.value != null ? { value: c.value } : {}), ...(c.durationSeconds != null ? { durationSeconds: c.durationSeconds } : {}) })) });
      parts.push(said || timed.map(conditionLabel).join(", "));
    } catch (err) {
      console.error(`${MODULE_ID} | #2993: ${item.name}'s conditions on ${who} failed:`, err?.message ?? err);
      notes.push(`${who}: apply ${timed.map(conditionLabel).join(", ")} from ${item.name} by hand (${err?.message ?? err})`);
    }
  }
  for (const c of healing) {
    const state = await (deps.applyUntilHealed ?? applyUntilHealed)(victim, { source: untilHealedSource(combatant), value: c.value, conditionSlug: c.slug });
    if (state === "failed") notes.push(`${who}: apply ${conditionLabel(c)} until healed from ${item.name} by hand`);
    else parts.push(`${conditionLabel(c)} until healed${state === "present" ? " (already)" : ""}`);
  }
  for (const p of persistent) {
    if (immuneToType(victim.actor, p.type)) {
      parts.push(`immune to ${p.type}`);
      continue;
    }
    try {
      await (deps.addPersistentDamage ?? addPersistentDamage)(victim.actor, p);
      parts.push(`${p.formula} persistent ${p.type}`);
    } catch (err) {
      console.error(`${MODULE_ID} | #2993: ${item.name}'s persistent damage to ${who} failed:`, err?.message ?? err);
      notes.push(`${who}: ${p.formula} persistent ${p.type} from ${item.name} could not be applied; apply it by hand`);
    }
  }
  return parts.length ? `; ${parts.join(", ")}` : "";
}

/**
 * Executes a chosen Swarming Bites. Re-resolves the row and the enemies in the swarm's space from the live board; `{ performed: false }` (nothing
 * spent) when the row drifted or no enemy is in the space. Otherwise the item card is posted, the damage rolled once, and each enemy saves and takes
 * that degree's share independently (one failure never stops the others); a creature that failed (per the row) is exposed; then the follow-up runs once
 * for each enemy that took damage. Returns `{ performed, attacks: 0, text, tone, results, damagedIds, gmNote? }`; never throws.
 */
export async function executeSwarmingBites(combat, combatant, candidate, item, deps) {
  const entry = swarmingBitesEntryFor(combatant?.actor, item, await loadSwarmingBitesTable());
  if (!entry) return { performed: false };
  if (!enemiesInOwnSpace(combat, combatant, deps).length) return { performed: false };
  const victims = creaturesInOwnSpace(combat, combatant, deps, entry.audience);
  if (!victims.length) return { performed: false };

  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2799: posting ${item.name} failed:`, err?.message ?? err);
  }

  const label = `${item.name} (${entry.cost} ${entry.cost === 1 ? "action" : "actions"})`;
  const notes = [];
  if (entry.gmNote) notes.push(entry.gmNote); // #2993: the unmodelled rider, once per cast
  const results = [];
  const damagedIds = [];
  const damagedViews = [];
  const damageList = damageListOf(entry);
  const immediate = damageList.filter((d) => !d.persistent); // #2993: the persistent entries are conditions, not part of the roll
  const damageText = immediate.map((d) => `${d.formula} ${d.type}`).join(" + ");
  let damageRoll = null;
  try {
    const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
    if (DamageRollClass) {
      damageRoll = new DamageRollClass(immediate.map((d) => `(${d.formula})[${d.type}]`).join(","));
      await damageRoll.evaluate();
      try {
        await damageRoll.toMessage?.({ flavor: `${esc(label)}: ${damageText}`, speaker: globalThis.ChatMessage?.getSpeaker?.({ actor: combatant.actor, token: combatant.token }) });
      } catch (err) {
        console.warn(`${MODULE_ID} | #2799: posting ${item.name}'s damage roll failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2799: rolling ${item.name}'s damage failed:`, err?.message ?? err);
    damageRoll = null;
  }
  if (!damageRoll) {
    notes.push(`${label}: the ${damageText} damage roll failed; resolve it by hand for ${victims.map(nameOf).join(", ")}.`);
    return { performed: true, attacks: 0, text: `${label}: the damage roll failed; the GM resolves it by hand`, tone: "neutral", results, damagedIds, gmNote: notes.join("\n") };
  }

  const descriptor = { save: entry.save.type, dc: entry.save.dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: ["area-effect"] };
  let afflictionDeps = null;
  const described = [];
  let totalDealt = 0;
  for (const victim of victims) {
    const who = nameOf(victim);
    try {
      const outcome = await deps.rollSave(combatant, victim, item, descriptor);
      if (!outcome) {
        notes.push(`${who}: no save result -- resolve ${item.name} for it by hand`);
        results.push({ targetId: victim.id, text: "no save result -- resolve by hand", tone: "neutral" });
        continue;
      }
      const before = hitPointsOf(victim.actor);
      await deps.applyBasicSaveDamage(damageRoll, outcome, victim, combatant, { rollOptions: areaDamageOptionsFor({ item }) }); // #3248/#3385: area iff the ability text says options:area-damage (a few swarms have none)
      const after = hitPointsOf(victim.actor);
      const lost = before !== null && after !== null ? before - after : 0;
      const damaged = outcome !== "criticalSuccess" && lost > 0;
      if (damaged) { if (!damagedIds.includes(victim.id)) damagedIds.push(victim.id); damagedViews.push(victim); } // #4393: one entry per damaged SEGMENT for the follow-up
      totalDealt += lost > 0 && outcome !== "criticalSuccess" ? lost : 0;
      const row = { targetId: victim.id, outcome, text: `${who} ${outcome.replace(/([A-Z])/g, " $1").toLowerCase()}s the save${damaged ? `, takes ${lost} damage` : ", takes no damage"}`, tone: damaged ? "success" : "failure" };
      if (entry.exposure?.on.includes(outcome)) {
        if (isDeadVictim(victim)) notes.push(`${who} was reduced to 0 HP; if it is still alive, expose it to ${entry.exposure.affliction} by hand.`);
        else {
          try {
            afflictionDeps ??= await deps.afflictions(combat);
            row.exposure = await applyExposure({ combatant, item, target: victim, afflictions: afflictionDeps }, { affliction: entry.exposure.affliction });
            row.text += `; ${row.exposure}`;
          } catch (err) {
            console.error(`${MODULE_ID} | #2799: exposing ${who} failed:`, err?.message ?? err);
            notes.push(`${item.name}: expose ${who} to ${entry.exposure.affliction} by hand (${err?.message ?? err}).`);
          }
        }
      }
      if (entry.degrees?.[outcome] || damageList.some((d) => d.persistent)) {
        row.text += await applyDegreeResults({ combat, combatant, item, victim, outcome, entry, damaged, damageList, deps, notes });
      }
      described.push(row.text);
      results.push(row);
    } catch (err) {
      console.error(`${MODULE_ID} | #2799: ${item.name} on ${who} failed:`, err?.message ?? err);
      notes.push(`${who}: failed (${err?.message ?? err}) -- resolve by hand`);
      results.push({ targetId: victim.id, text: "could not be resolved -- resolve by hand", tone: "neutral" });
    }
  }

  // #2993: "gains temporary Hit Points equal to the damage dealt" (the larger of it and what the swarm has; temporary HP never stack)
  let gained = "";
  if (entry.tempHpFromDamage && totalDealt > 0) {
    try {
      await (deps.writeTempHp ?? writeLargerTempHp)(combatant.actor, totalDealt);
      gained = `${nameOf(combatant)} gains ${totalDealt} temporary Hit Points`;
    } catch (err) {
      console.error(`${MODULE_ID} | #2993: ${item.name}'s temporary HP failed:`, err?.message ?? err);
      notes.push(`${nameOf(combatant)}: give it ${totalDealt} temporary Hit Points from ${item.name} by hand`);
    }
  }

  // The follow-up (Blood Drain) is a free action triggered by each enemy that took damage from this action: once per damaged enemy, after the bites.
  const drained = [];
  if (entry.followUp && typeof deps.applyBloodDrain === "function") {
    for (const victim of damagedViews) {
      if (isDeadVictim(victim)) {
        notes.push(`${nameOf(victim)} was reduced to 0 HP by ${item.name}: ${entry.followUp.name} triggers for it; resolve it by hand if it is still alive.`);
        continue;
      }
      try {
        const out = await deps.applyBloodDrain(entry.followUp, victim);
        if (out?.performed) drained.push(out.text ?? `${nameOf(victim)} is drained`);
        if (out?.gmNote) notes.push(out.gmNote);
      } catch (err) {
        console.error(`${MODULE_ID} | #2799: ${entry.followUp.name} on ${nameOf(victim)} failed:`, err?.message ?? err);
        notes.push(`${entry.followUp.name} on ${nameOf(victim)}: failed (${err?.message ?? err}) -- resolve by hand`);
      }
    }
  }

  const text = [`${label}: ${described.join("; ") || "no creature resolved"}`, ...(gained ? [gained] : []), ...(drained.length ? [`${entry.followUp.name}: ${drained.join("; ")}`] : [])].join(". ");
  return { performed: true, attacks: 0, text, tone: damagedIds.length ? "success" : "neutral", results, damagedIds, ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}
