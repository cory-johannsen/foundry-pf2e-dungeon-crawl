/**
 * #2981: the Pleroma's spheres of creation and oblivion (pf2e 8.7.2, Monster Core, level 20).
 *
 * Generate Sphere (2 actions; concentrate, divine): "The pleroma manifests a 2-foot-diameter sphere of energy -- either a white sphere of creation ... or
 * a black sphere of oblivion ... A sphere vanishes after 1 minute, when it is more than 300 feet from the pleroma, or when the pleroma Generates a Sphere
 * of that type again. A sphere of oblivion winks out of existence when it vanishes, but a sphere of creation explodes in blinding light -- each
 * creature in a 30-foot emanation must succeed at a DC 43 Fortitude save or be permanently Blinded. This is a light effect."
 * Propel Sphere (1 action; requires an active sphere): the sphere flies 10 feet in any direction ignoring difficult terrain and "can enter the space of a
 * creature; when it does, the creature takes 20d6 damage with a DC 43 Fortitude save. This is an incapacitation effect" (success no damage and pushed out
 * of the sphere; failure full damage -- vitality for creation, void for oblivion, "regardless of its normal immunities" -- then pushed out; critical
 * failure double); "a creature reduced to 0 HP is slain ... restored only via a Wish ritual ... This is a death effect."
 *
 * The module has no mobile marker, so a sphere is a ONE-SQUARE Region flagged `flags.pf2e-dungeon-crawl.pleromaSphere = { ownerCombatantId,
 * ownerTokenId, kind, createdWorldTime, expiresAtWorldTime, endsWithCombat, maxFeetFromOwner, emanationFeet, dc }`, named and coloured white (creation) or
 * black (oblivion). It is NOT flagged `spellRegion`, so spell-region.mjs's sweep never sees it; this file's own sweep (registerPleromaHooks) ends it.
 * The reviewed rows (data/npc-pleroma-spheres.json, schema in data/schema/) pin each item by `descriptionHash`, the carrier's name and the item's own
 * numbers; a changed text drops only its row.
 *
 * Named limits (also in the rows' `limitations`): the matter a sphere of creation makes and the objects a sphere of oblivion destroys are GM notes on the
 * Propel Sphere card; Reality Twist is another reaction; the damage bypasses immunities only (#3329): `applyBasicSaveDamage` passes the one-shot
 * `pf2edcIwr` key (PROPEL_IMMUNITY_BYPASS) that the applyDamage wrapper (reaction-intercept.mjs) honours, so resistances and weaknesses still apply. With the wrapper
 * absent (its interception check failed) it falls back to pf2e's `skipIWR`, which skips resistances and weaknesses too, and the GM note says so.
 *
 * #2388: this file imports no combat module. `deps` (dungeon-combat.mjs PLEROMA_CORE, plus per-call overrides): isActiveGM(), worldTime(),
 * opponents(combat, c), allies(combat, c), footprints(combat, c) -> footprints of every other creature, lineOfSight(combat, a, b),
 * creaturesInShapeAt(combat, center, { feet }), rollSave(combatant, target, item, descriptor) -> outcome | null, applyBasicSaveDamage(roll, outcome, target,
 * attacker, { iwrBypass | skipIWR }), wrapperInstalled() (optional), applyCondition(combat, target, condition, { source }), kill(combatant), combatsOf(), scenesOf(), actionItems(actor),
 * whisperGm(html), postChat(html).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { troopTokens, segmentViewOf } from "./troop-segments.mjs"; // #4432
import { actionItemSlug, FEAT_TURN_GATING_TRAITS, footprintGapSquares } from "./combat-primitives.mjs";
import { footprint, freeSpot, isPositionChange } from "./placement.mjs";
import { listOf } from "./spell-region.mjs";
import { immuneToEffectTraits } from "./effect-trait-immunity.mjs";
import { isDamageWrapperInstalled, iwrKeysSeen } from "./damage-wrapper-state.mjs"; // #3329
import { placeToken } from "./scripted-move.mjs"; // #3820
import { noteArrival, positionOf } from "./token-destination.mjs"; // #3859

export const MODULE_ID = "pf2e-dungeon-crawl";
export const SPHERE_FLAG = "pleromaSphere";
export const GENERATE_FAMILY = "pleromaGenerate";
export const PROPEL_FAMILY = "pleromaPropel";
export const KINDS = Object.freeze(["oblivion", "creation"]); // oblivion first: its path is preferred when both are active
const DAMAGE_TYPE = Object.freeze({ creation: "vitality", oblivion: "void" });
const SAVES = Object.freeze(["reflex", "fortitude", "will"]);
const ABILITIES = Object.freeze(["generateSphere", "propelSphere"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const FORMULA_RE = /^\d+d\d+(?:\+\d+)?$/;
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

/* ---------------------------------------------------------------- the reviewed table */

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "heldBy", "ability", "save", "sphere", "propel", "limitations", "reviewer", "fixture"], "entry", p);
  if (!/^pleroma\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be pleroma|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be an integer 1-3");
  if (!Array.isArray(e.heldBy) || !e.heldBy.length || !e.heldBy.every(isStr)) p.push("heldBy must be a non-empty list of creature names");
  if (!ABILITIES.includes(e.ability)) p.push(`ability must be one of ${ABILITIES.join("/")}`);
  if (!isObj(e.save) || !SAVES.includes(e.save.type) || !posInt(e.save.dc)) p.push("save must be { type: reflex/fortitude/will, dc }");
  else noExtra(e.save, ["type", "dc"], "save", p);
  const s = e.sphere;
  if (e.ability === "generateSphere") {
    if (!isObj(s) || !posInt(s.lifetimeSeconds) || !posInt(s.maxFeetFromOwner) || !posInt(s.emanationFeet)) p.push("a generateSphere row needs sphere { lifetimeSeconds, maxFeetFromOwner, emanationFeet }");
    else noExtra(s, ["lifetimeSeconds", "maxFeetFromOwner", "emanationFeet"], "sphere", p);
    if (e.propel !== undefined) p.push("a generateSphere row has no propel block");
  } else if (s !== undefined) p.push("only a generateSphere row has a sphere block");
  const pr = e.propel;
  if (e.ability === "propelSphere") {
    const d = pr?.damage;
    if (!isObj(pr) || !posInt(pr.moveFeet) || !isObj(d) || !FORMULA_RE.test(String(d.formula)) || !isStr(d.creation) || !isStr(d.oblivion)) p.push("a propelSphere row needs propel { moveFeet, damage: { formula, creation, oblivion } }");
    else {
      noExtra(pr, ["moveFeet", "damage"], "propel", p);
      noExtra(d, ["formula", "creation", "oblivion"], "propel.damage", p);
    }
  } else if (pr !== undefined && e.ability !== "propelSphere") p.push("only a propelSphere row has a propel block");
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validatePleromaTable(raw) {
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
export async function loadPleromaTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-pleroma-spheres.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validatePleromaTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2981: skipping pleroma ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2981: pleroma table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadPleromaTable` has resolved. */
export function getPleromaTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setPleromaTable(entries) {
  TABLE_CACHE = entries;
}

const CHECK_RE = /@Check\[([a-z]+)\|dc:(\d+)/;
const TEMPLATE_RE = /@Template\[emanation\|distance:(\d+)\]/;
const DAMAGE_RE = /@Damage\[(\d+d\d+)\[([a-z]+)\]\]/g;

/**
 * The row whose name and description hash match `item`, whose `heldBy` names `actor`, and whose save DC (and the emanation of Generate Sphere, the two
 * 20d6 damages of Propel Sphere) are the numbers the item's own enrichers carry; null otherwise (a changed number or text drops the row).
 */
export function pleromaEntryFor(actor, item, table = getPleromaTable()) {
  if (!actor || !item || !Array.isArray(table) || !table.length) return null;
  const html = item.system?.description?.value;
  if (typeof html !== "string") return null;
  const hash = descriptionHash(html);
  const entry = table.find((e) => e.name === item.name && e.descriptionHash === hash && e.heldBy.includes(actor.name));
  if (!entry) return null;
  const check = html.match(CHECK_RE);
  if (!check || check[1] !== entry.save.type || Number(check[2]) !== entry.save.dc) return null;
  if (entry.ability === "generateSphere") {
    const area = html.match(TEMPLATE_RE);
    if (!area || Number(area[1]) !== entry.sphere.emanationFeet) return null;
  } else {
    const found = [...html.matchAll(DAMAGE_RE)].map((m) => `${m[1]}[${m[2]}]`);
    const want = [`${entry.propel.damage.formula}[${entry.propel.damage.creation}]`, `${entry.propel.damage.formula}[${entry.propel.damage.oblivion}]`];
    if (found.length !== 2 || !want.every((w) => found.includes(w))) return null;
  }
  return entry;
}

/* ---------------------------------------------------------------- the sphere Region */

const GENERATE_DEFAULTS = Object.freeze({ lifetimeSeconds: 60, maxFeetFromOwner: 300, emanationFeet: 30, dc: 43 });
const defaultIsActiveGM = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false;
const defaultWorldTime = () => globalThis.game?.time?.worldTime ?? 0;
const gridOf = (scene) => scene?.grid?.size ?? 100;
const gridFeetOf = (scene) => scene?.grid?.distance ?? 5;

/** The sphere flag of a Region (the plain object, or the document's own getFlag), or null for any other Region. */
export const sphereFlagOf = (region) => region?.flags?.[MODULE_ID]?.[SPHERE_FLAG] ?? region?.getFlag?.(MODULE_ID, SPHERE_FLAG) ?? null;

/** The grid square {gx, gy} of a sphere Region's one rectangle, or null when it has none. */
export function sphereCell(region, gridSize) {
  const shape = Array.from(region?.shapes ?? region?._source?.shapes ?? [])[0];
  if (![shape?.x, shape?.y].every(Number.isFinite)) return null;
  return { gx: Math.round(shape.x / gridSize), gy: Math.round(shape.y / gridSize) };
}

/** A token-like rectangle for a grid square (what the module's distance and line-of-sight readers take). */
export const cellToken = (cell, gridSize) => ({ x: cell.gx * gridSize, y: cell.gy * gridSize, width: 1, height: 1 });

const rectangleOf = (cell, gridSize) => ({ type: "rectangle", x: cell.gx * gridSize, y: cell.gy * gridSize, width: gridSize, height: gridSize, rotation: 0, hole: false });

/** The spheres on `scene` ({ region, flag, cell }), those of `ownerCombatantId` only when given. */
export function spheresOf(scene, ownerCombatantId = null) {
  const grid = gridOf(scene);
  const out = [];
  for (const region of listOf(scene?.regions)) {
    const flag = sphereFlagOf(region);
    if (!flag || (ownerCombatantId && flag.ownerCombatantId !== ownerCombatantId)) continue;
    const cell = sphereCell(region, grid);
    if (cell) out.push({ region, flag, cell });
  }
  return out;
}

/** PF2e distance in feet between two token-like rectangles (every second diagonal counts double; Player Core, Measuring Distance). */
export function feetBetween(a, b, gridSize, gridFeet = 5) {
  const { dx, dy } = footprintGapSquares(a, b, gridSize);
  const diagonal = Math.min(dx, dy);
  return (Math.max(dx, dy) - diagonal + diagonal + Math.floor(diagonal / 2)) * gridFeet;
}

const inScene = (scene, cell, gw = 1, gh = 1) => cell.gx >= 0 && cell.gy >= 0 && (cell.gx + gw) * gridOf(scene) <= (scene?.width ?? Infinity) && (cell.gy + gh) * gridOf(scene) <= (scene?.height ?? Infinity);
const cellKey = (c) => `${c.gx},${c.gy}`;
const sphereFootprints = (scene) => spheresOf(scene).map((s) => ({ gx: s.cell.gx, gy: s.cell.gy, gw: 1, gh: 1 }));
const overlapsAny = (cell, list) => list.some((f) => cell.gx >= f.gx && cell.gx < f.gx + f.gw && cell.gy >= f.gy && cell.gy < f.gy + f.gh);

/** The nearest living opponent of `combatant` by PF2e feet (ties by id), or null. */
function nearestOpponent(combat, combatant, deps) {
  const grid = gridOf(combat?.scene);
  const feet = gridFeetOf(combat?.scene);
  let best = null;
  for (const c of deps.opponents?.(combat, combatant) ?? []) {
    if (!c?.token || c.isDefeated) continue;
    const d = feetBetween(combatant.token, c.token, grid, feet);
    if (!best || d < best.d || (d === best.d && String(c.id) < String(best.c.id))) best = { c, d };
  }
  return best?.c ?? null;
}

/**
 * The open square a new sphere appears in: adjacent to the pleroma's footprint, free of other creatures and spheres, in the scene and in clear line,
 * the one nearest the nearest enemy (smallest gap in squares), ties row-major. Null when none is open.
 */
export function chooseSphereSquare(combat, combatant, deps) {
  const scene = combat?.scene;
  const grid = gridOf(scene);
  const fp = footprint(combatant.token, grid);
  const occupied = [...(deps.footprints?.(combat, combatant) ?? []), ...sphereFootprints(scene)];
  const foe = nearestOpponent(combat, combatant, deps);
  let best = null;
  for (let gy = fp.gy - 1; gy <= fp.gy + fp.gh; gy += 1) {
    for (let gx = fp.gx - 1; gx <= fp.gx + fp.gw; gx += 1) {
      const cell = { gx, gy };
      if (overlapsAny(cell, [fp]) || overlapsAny(cell, occupied) || !inScene(scene, cell)) continue;
      if (deps.lineOfSight && !deps.lineOfSight(combat, combatant.token, cellToken(cell, grid))) continue;
      let gap = 0;
      if (foe?.token) {
        const g = footprintGapSquares(cellToken(cell, grid), foe.token, grid);
        gap = Math.max(g.dx, g.dy);
      }
      if (!best || gap < best.gap || (gap === best.gap && (gy < best.cell.gy || (gy === best.cell.gy && gx < best.cell.gx)))) best = { cell, gap };
    }
  }
  return best?.cell ?? null;
}

/** The Region data of one sphere: one grid square, named and coloured by kind, carrying the module's flag. */
export function buildSphereRegionData({ kind, cell, gridSize, worldTime, combatant, params = GENERATE_DEFAULTS }) {
  return {
    name: kind === "creation" ? "Sphere of creation" : "Sphere of oblivion",
    color: kind === "creation" ? "#ffffff" : "#000000",
    shapes: [rectangleOf(cell, gridSize)],
    visibility: globalThis.CONST?.REGION_VISIBILITY?.ALWAYS ?? 2,
    highlightMode: "coverage",
    displayMeasurements: false,
    flags: {
      [MODULE_ID]: {
        [SPHERE_FLAG]: {
          ownerCombatantId: combatant.id,
          ownerTokenId: combatant.token?.id ?? null,
          kind,
          createdWorldTime: worldTime,
          expiresAtWorldTime: worldTime + params.lifetimeSeconds,
          endsWithCombat: true, // the Region's own flag read by removeCombatSpheres, not an effect duration (the module's lifetime rule, owner-approved)
          maxFeetFromOwner: params.maxFeetFromOwner,
          emanationFeet: params.emanationFeet,
          dc: params.dc,
        },
      },
    },
  };
}

const placing = new Set();

/**
 * Generates a sphere of `kind` for `combatant`: the older sphere of that kind (the same pleroma's) vanishes first -- exploding if it is creation, as the
 * text says (the AI never offers this; a GM can) -- then a one-square Region is placed in the chosen open square. Returns `{ placed, regionId?,
 * replaced?, cell?, reason? }` and never throws: a failure is warned and the action goes on. `deps.params` overrides the row's sphere numbers.
 */
export async function placeSphere(scene, combatant, kind, deps = {}) {
  const key = `${scene?.id}:${combatant?.id}:${kind}`;
  try {
    if (!(deps.isActiveGM ?? defaultIsActiveGM)()) return { placed: false, reason: "not the active GM" };
    if (!scene || !combatant?.token || !KINDS.includes(kind)) return { placed: false, reason: "no scene, token or kind" };
    if (placing.has(key)) return { placed: false, reason: "already being placed" };
    placing.add(key);
    const combat = combatant.combat;
    let replaced = false;
    for (const old of spheresOf(scene, combatant.id).filter((s) => s.flag.kind === kind)) {
      await vanishSphere(scene, old.region, { explode: true, reason: "Generated again" }, deps);
      replaced = true;
    }
    const cell = chooseSphereSquare(combat, combatant, deps);
    if (!cell) return { placed: false, replaced, reason: "no open square beside the pleroma" };
    const data = buildSphereRegionData({ kind, cell, gridSize: gridOf(scene), worldTime: (deps.worldTime ?? defaultWorldTime)(), combatant, params: { ...GENERATE_DEFAULTS, ...(deps.params ?? {}) } });
    const [region] = (await scene.createEmbeddedDocuments("Region", [data])) ?? [];
    return { placed: true, regionId: region?.id, replaced, cell };
  } catch (err) {
    const reason = err?.message ?? String(err);
    console.warn(`${MODULE_ID} | #2981: placing the sphere of ${kind} failed:`, reason);
    return { placed: false, reason };
  } finally {
    placing.delete(key);
  }
}

/* ---------------------------------------------------------------- the vocabulary entries */

const KIND_LABEL = Object.freeze({ creation: "sphere of creation (white, vitality)", oblivion: "sphere of oblivion (black, void)" });

/** The vocabulary entry fields every Pleroma candidate shares. */
function baseEntry(item, entry, family, kind) {
  return {
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family, cost: entry.cost, traits: (item.system?.traits?.value ?? []).filter((t) => FEAT_TURN_GATING_TRAITS.includes(t)),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, effect: kind, entryKey: entry.key,
  };
}

/** The one-line description of a Generate Sphere offer. */
export function describeGenerateOffer(entry, kind, cell) {
  const boom = kind === "creation"
    ? `when it vanishes it explodes: each creature in a ${entry.sphere.emanationFeet}-foot emanation (allies and the pleroma too) that fails a DC ${entry.save.dc} Fortitude save is permanently Blinded`
    : "it winks out when it vanishes";
  return `${entry.name}: manifest a ${KIND_LABEL[kind]} in the open square beside the pleroma (${cell.gx},${cell.gy}); it lasts 1 minute and ends beyond ${entry.sphere.maxFeetFromOwner} feet; ${boom}; best used early in the fight, and Propel Sphere then drives it into the enemy`;
}

/**
 * The vocabulary entries for `item` when it is a reviewed Pleroma row, else null (the caller treats the item as any other). `[]` when it is reviewed
 * but not offered now (too few actions, no open square, the kind already active, no active sphere). Generate Sphere: one entry per kind with none of
 * that kind active (the AI never regenerates). Propel Sphere: one entry per active sphere, oblivion first, with its best destination.
 */
export async function pleromaEntries(combat, combatant, item, actionsRemaining, deps) {
  const entry = pleromaEntryFor(combatant?.actor, item, await loadPleromaTable());
  if (!entry) return null;
  if (!(actionsRemaining >= entry.cost) || !combatant?.token || !combat?.scene) return [];
  const mine = spheresOf(combat.scene, combatant.id);
  if (entry.ability === "generateSphere") {
    const cell = chooseSphereSquare(combat, combatant, deps);
    if (!cell) return [];
    return KINDS.filter((kind) => !mine.some((s) => s.flag.kind === kind)).map((kind) => ({
      ...baseEntry(item, entry, GENERATE_FAMILY, kind), targetId: null, affectedIds: [], summary: describeGenerateOffer(entry, kind, cell),
    }));
  }
  const out = [];
  for (const kind of KINDS) {
    const sphere = mine.find((s) => s.flag.kind === kind);
    if (!sphere) continue;
    const plan = bestPropel(combat, combatant, sphere, entry, deps);
    if (!plan) continue;
    out.push({
      ...baseEntry(item, entry, PROPEL_FAMILY, kind), targetId: null, affectedIds: plan.enemies.map((c) => c.id), direction: plan.direction,
      summary: describePropelOffer(entry, kind, plan),
    });
  }
  return out;
}

/** The one-line description of a Propel Sphere offer. */
export function describePropelOffer(entry, kind, plan) {
  const hit = plan.enemies.length ? `it crosses ${plan.enemies.length === 1 ? "1 enemy" : `${plan.enemies.length} enemies`} (${plan.enemies.map(nameOf).join(", ")}), each making a DC ${entry.save.dc} Fortitude save (incapacitation) against ${entry.propel.damage.formula} ${DAMAGE_TYPE[kind]} damage (failure and then pushed out, critical failure double, a creature reduced to 0 HP is slain)` : "it crosses no creature and closes on the enemy";
  return `${entry.name}: fly the ${KIND_LABEL[kind]} ${entry.propel.moveFeet} feet ${plan.directionName} to (${plan.end.gx},${plan.end.gy}); ${hit}${kind === "oblivion" ? "; preferred over the sphere of creation's path" : ""}`;
}

/* ---------------------------------------------------------------- Propel Sphere: the flight */

/** The eight directions in the order ties are broken. */
export const DIRECTIONS = Object.freeze([
  { name: "north", dx: 0, dy: -1 }, { name: "northeast", dx: 1, dy: -1 }, { name: "east", dx: 1, dy: 0 }, { name: "southeast", dx: 1, dy: 1 },
  { name: "south", dx: 0, dy: 1 }, { name: "southwest", dx: -1, dy: 1 }, { name: "west", dx: -1, dy: 0 }, { name: "northwest", dx: -1, dy: -1 },
]);

/** The cells the sphere enters flying up to `moveFeet` from `start` in direction `index`, by PF2e's diagonal rule (a second diagonal square is 10 feet more), inside the scene. */
export function flightPath(scene, start, index, moveFeet = 10) {
  const dir = DIRECTIONS[index];
  const gridFeet = gridFeetOf(scene);
  const path = [];
  let spent = 0;
  let diagonals = 0;
  let cell = start;
  for (;;) {
    const next = { gx: cell.gx + dir.dx, gy: cell.gy + dir.dy };
    const diagonal = dir.dx !== 0 && dir.dy !== 0;
    const cost = diagonal ? (diagonals % 2 === 0 ? gridFeet : gridFeet * 2) : gridFeet;
    if (spent + cost > moveFeet || !inScene(scene, next)) break;
    spent += cost;
    if (diagonal) diagonals += 1;
    path.push(next);
    cell = next;
  }
  return path;
}

/** The living creatures (combatants) whose footprint covers any of `cells`, each once, in the order the path first reaches them. */
function creaturesEntered(combat, cells) {
  const out = [];
  const seen = new Set();
  const grid = gridOf(combat?.scene);
  for (const cell of cells) {
    for (const c of Array.from(combat?.combatants ?? [])) {
      if (!c?.token || c.isDefeated) continue;
      // #4432: a troop is tested on every segment token (not the lead alone) and each entered segment is its own entry, so it saves separately
      const tokens = troopTokens(c);
      const parts = tokens.length > 1 ? tokens.map((t) => ({ key: `${c.id}|${t.id}`, token: t, creature: segmentViewOf(c, t) })) : [{ key: c.id, token: c.token, creature: c }];
      for (const part of parts) {
        if (seen.has(part.key) || !overlapsAny(cell, [footprint(part.token, grid)])) continue;
        seen.add(part.key);
        out.push(part.creature);
      }
    }
  }
  return out;
}

/**
 * The best flight of one sphere, or null when no direction is worth flying: the most enemies crossed and no ally (the pleroma counts as one), then the end
 * nearest the nearest enemy, then the direction order. A flight crossing no enemy is offered only when it closes on one.
 */
export function bestPropel(combat, combatant, sphere, entry, deps) {
  const scene = combat?.scene;
  const grid = gridOf(scene);
  const feet = gridFeetOf(scene);
  const enemyIds = new Set((deps.opponents?.(combat, combatant) ?? []).map((c) => c.id));
  const foe = nearestOpponent(combat, combatant, deps);
  const distToFoe = (cell) => (foe?.token ? feetBetween(cellToken(cell, grid), foe.token, grid, feet) : Infinity);
  let best = null;
  DIRECTIONS.forEach((dir, index) => {
    const path = flightPath(scene, sphere.cell, index, entry.propel.moveFeet);
    if (!path.length) return;
    const crossed = creaturesEntered(combat, path);
    if (crossed.some((c) => !enemyIds.has(c.id))) return; // an ally (or the pleroma) in the path
    const end = path.at(-1);
    const score = { enemies: crossed.length, dist: distToFoe(end), index };
    if (!score.enemies && !(score.dist < distToFoe(sphere.cell))) return;
    if (!best || score.enemies > best.score.enemies || (score.enemies === best.score.enemies && (score.dist < best.score.dist || (score.dist === best.score.dist && index < best.score.index)))) {
      best = { score, direction: index, directionName: dir.name, path, end, enemies: crossed, nearestId: foe?.id ?? null };
    }
  });
  return best;
}

const SAVE_VERB = Object.freeze({ criticalSuccess: "critically succeeds at", success: "succeeds at", failure: "fails", criticalFailure: "critically fails" });
const saveVerb = (o) => SAVE_VERB[o] ?? `rolls ${o} on`;

/** Moves a token to a grid square: placeToken, a displace move marked pf2edcScripted (#3820; never a wall-constrained update). */
async function moveToken(token, cell, gridSize) {
  await placeToken(token, { x: cell.gx * gridSize, y: cell.gy * gridSize });
}

/**
 * Pushes `victim` out of the sphere to the nearest open square (nearest ring, then row-major): never on another creature, a sphere or the
 * flight's own squares, in the scene, in clear line from the sphere. Returns the square or null when none is open (the GM is told).
 */
export async function pushOutCell(combat, victim, blocked, deps) {
  const scene = combat?.scene;
  const grid = gridOf(scene);
  const fp = footprint(victim.token, grid);
  const occupied = [...(deps.footprints?.(combat, victim) ?? []), ...sphereFootprints(scene), ...blocked.map((c) => ({ gx: c.gx, gy: c.gy, gw: 1, gh: 1 }))];
  const origin = blocked.at(-1) ?? { gx: fp.gx, gy: fp.gy };
  const spot = freeSpot({
    occupied, gx: fp.gx, gy: fp.gy, gw: fp.gw, gh: fp.gh, maxRing: 8,
    accept: (s) => inScene(scene, s, s.gw, s.gh) && (!deps.lineOfSight || deps.lineOfSight(combat, cellToken(origin, grid), cellToken(s, grid))),
  });
  if (!spot) return null;
  await moveToken(victim.token, spot, grid);
  return { gx: spot.gx, gy: spot.gy };
}

/** #3329: the immunity-only bypass Propel Sphere sends (pack text: "regardless of its normal immunities"); the one `pf2edcIwr` adjustment, `immunityIgnore` for every type. */
export const PROPEL_IMMUNITY_BYPASS = Object.freeze([Object.freeze({ source: "Propel Sphere", kind: "immunityIgnore", types: "all", appliesTo: "both" })]);
/** #3329: whether the applyDamage wrapper (the only reader of the `pf2edcIwr` key) is installed: the installer's own record, not a marker on the outer function (libWrapper can sit on top of it and hide the marker). */
const defaultWrapperInstalled = () => isDamageWrapperInstalled();

const hpOf = (c) => Number(c?.actor?.system?.attributes?.hp?.value ?? c?.actor?.attributes?.hp?.value);
/** Hit points plus temporary hit points: what a damage application can draw down. */
const poolOf = (c) => hpOf(c) + (Number(c?.actor?.system?.attributes?.hp?.temp ?? c?.actor?.attributes?.hp?.temp) || 0);

/**
 * One creature the sphere enters: the DC save (incapacitation, a death effect), then by degree -- success or critical success: pushed out; failure: the damage
 * (a failure full, a critical failure doubled, immunities bypassed) then pushed out; 0 HP: slain instead. Returns { text, slain?, note? }; never throws.
 */
async function resolveEntered(combat, combatant, item, entry, kind, victim, path, deps) {
  const who = nameOf(victim);
  const type = DAMAGE_TYPE[kind];
  try {
    const descriptor = { save: entry.save.type, dc: entry.save.dc, traits: ["incapacitation", "death", type], rollOptions: [] };
    const outcome = await deps.rollSave(combatant, victim, item, descriptor);
    if (!outcome) return { text: `${who}: no save result`, note: `${who}: no save result -- resolve ${item.name} for it by hand (DC ${entry.save.dc} Fortitude, ${entry.propel.damage.formula} ${type})` };
    const out = { outcome };
    if (outcome === "failure" || outcome === "criticalFailure") {
      const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
      if (!DamageRollClass) return { text: `${who} ${saveVerb(outcome)} the save`, note: `${who}: the damage roll is unavailable -- apply ${entry.propel.damage.formula} ${type}${outcome === "criticalFailure" ? " doubled" : ""} by hand, ignoring immunities` };
      const roll = new DamageRollClass(`(${entry.propel.damage.formula})[${type}]`);
      await roll.evaluate();
      try {
        await roll.toMessage?.({ flavor: `${esc(item.name)}: ${entry.propel.damage.formula} ${type}`, speaker: globalThis.ChatMessage?.getSpeaker?.({ actor: combatant.actor, token: combatant.token }) });
      } catch (err) {
        console.warn(`${MODULE_ID} | #2981: posting the sphere's damage roll failed:`, err?.message ?? err);
      }
      try {
        const wrapped = (deps.wrapperInstalled ?? defaultWrapperInstalled)() === true;
        if (!wrapped) out.note = `${who}: the applyDamage wrapper is not installed, so the damage fell back to the system's skipIWR and resistances and weaknesses were ignored too; the ability text waives immunities only -- adjust by hand`;
        // the wrapper's own count of keys received is the proof the bypass reached it (the real counter unless a test injects wrapperInstalled without one)
        const keysSeen = deps.keysSeen ?? (deps.wrapperInstalled ? null : iwrKeysSeen);
        const before = wrapped && keysSeen ? keysSeen() : null;
        const poolBefore = poolOf(victim);
        await deps.applyBasicSaveDamage(roll, outcome, victim, combatant, wrapped ? { iwrBypass: PROPEL_IMMUNITY_BYPASS } : { skipIWR: true }); // not-area: Propel Sphere hits the one creature (immunities only, #3329; skipIWR only as the wrapper-absent fallback)
        // #3329 (live): the damage landed and removed nothing (with the immunity bypass sent, the wrapper said it ignored the immunity, yet the system still dealt nothing): never silent
        if (Number(roll.total) > 0 && Number.isFinite(poolBefore) && poolOf(victim) >= poolBefore) out.note = `${who}: the sphere's damage was applied with the immunity bypass but the creature lost no Hit Points (the system still treated it as immune); apply the damage by hand`;
        if (before !== null && keysSeen() === before) out.note = `${who}: the applyDamage wrapper did not receive the immunity bypass (another module's wrapper may be bypassing it), so the sphere's damage was applied with the creature's normal immunities; check its Hit Points and apply the damage by hand if it was immune`;
      } catch (err) {
        // the damage may have landed before a later step (the defeat seam) threw: the hit points below still decide slain or pushed
        console.error(`${MODULE_ID} | #2981: applying the sphere's damage to ${who} failed:`, err?.message ?? err);
        out.note = `${out.note ? `${out.note}; ` : ""}${who}: applying the damage failed (${err?.message ?? err}) -- check its Hit Points`;
      }
      if (hpOf(victim) <= 0) {
        if (immuneToEffectTraits(victim.actor, ["death"])) out.note = `${out.note ? `${out.note}; ` : ""}${who} is immune to death effects: reduced to 0 HP, not slain`;
        else {
          await deps.kill(victim);
          return { ...out, slain: true, text: `${who} ${saveVerb(outcome)} the save and is slain, ${kind === "creation" ? "merged with new matter" : "completely destroyed"}; only a Wish ritual or similarly powerful effect restores it` };
        }
      }
      out.text = `${who} ${saveVerb(outcome)} the save, takes ${outcome === "criticalFailure" ? "double " : ""}${type} damage`;
    } else out.text = `${who} ${saveVerb(outcome)} the save, takes no damage`;
    const spot = await pushOutCell(combat, victim, path, deps);
    if (spot) out.text += `, pushed to (${spot.gx},${spot.gy})`;
    else out.note = `${out.note ? `${out.note}; ` : ""}${who}: no open square to be pushed to -- move it out of the sphere by hand`;
    return out;
  } catch (err) {
    console.error(`${MODULE_ID} | #2981: ${item.name} on ${who} failed:`, err?.message ?? err);
    return { text: `${who}: could not be resolved`, note: `${who}: failed (${err?.message ?? err}) -- resolve by hand` };
  }
}

const GM_NOTE_CREATION = "The sphere of creation creates new matter in its path, which the pleroma can have manifest as normal, difficult or greater difficult terrain, or a cube of solid matter (clay, wood, stone): the module places none; resolve it by hand.";
const GM_NOTE_OBLIVION = "The sphere of oblivion destroys unattended objects it touches (larger objects at one 10-foot cube per round of contact): the module tracks no objects; resolve it by hand.";

/** #3282, #3283: the spreadsheet-style column letters of `gx` (0 = A, 25 = Z, 26 = AA) then the row `gy + 1`: { gx: 1, gy: 3 } is B4. "" when unreadable. Never throws. */
export function squareLabel(cell) {
  const gx = cell?.gx;
  const gy = cell?.gy;
  if (!Number.isInteger(gx) || !Number.isInteger(gy) || gx < 0 || gy < 0) return "";
  let letters = "";
  for (let n = gx + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return `${letters}${gy + 1}`;
}

/** #3282, #3283: the labels of `path` (the { gx, gy } cells a sphere flew through) in path order, joined with ", "; "" for none. */
export function pathSquares(path) {
  return (Array.isArray(path) ? path : []).map(squareLabel).filter(Boolean).join(", ");
}

/** The creation note plus the squares the sphere crossed, so the GM can lay matter down without measuring (#3282). */
export const gmNoteCreation = (squares) => `${GM_NOTE_CREATION}${squares ? ` Squares crossed this Propel: ${squares}.` : ""}`;
/** The oblivion note plus the squares crossed and the combat round of contact (larger objects go one 10-foot cube per round, #3283). */
export const gmNoteOblivion = (squares, round) => `${GM_NOTE_OBLIVION}${squares ? ` Squares crossed this Propel: ${squares}.` : ""}${Number.isFinite(round) ? ` Round ${round} of contact.` : ""}`;

/**
 * Executes a chosen Propel Sphere. Re-resolves the row, the sphere and its flight from the live board; `{ performed: false }` (nothing spent) when the
 * row drifted, the sphere is gone or it cannot fly. The Region moves, then each creature whose space the sphere enters (the end square included) is
 * resolved in path order; a sphere ending beyond its limit from the pleroma vanishes (a sphere of creation exploding). Never throws.
 */
export async function executePropelSphere(combat, combatant, candidate, item, deps) {
  const entry = pleromaEntryFor(combatant?.actor, item, await loadPleromaTable());
  if (!entry || entry.ability !== "propelSphere") return { performed: false };
  const scene = combat?.scene;
  const kind = candidate?.effect;
  const sphere = spheresOf(scene, combatant.id).find((s) => s.flag.kind === kind);
  if (!sphere) return { performed: false };
  const index = Number.isInteger(candidate.direction) && candidate.direction >= 0 && candidate.direction < DIRECTIONS.length ? candidate.direction : bestPropel(combat, combatant, sphere, entry, deps)?.direction;
  const path = index === undefined ? [] : flightPath(scene, sphere.cell, index, entry.propel.moveFeet);
  if (!path.length) return { performed: false };
  const grid = gridOf(scene);
  const end = path.at(-1);
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2981: posting ${item.name} failed:`, err?.message ?? err);
  }
  try {
    await sphere.region.update({ shapes: [rectangleOf(end, grid)] });
  } catch (err) {
    console.error(`${MODULE_ID} | #2981: moving the sphere failed:`, err?.message ?? err);
    return { performed: true, attacks: 0, text: `${item.name}: the sphere could not be moved (see the console)`, tone: "neutral", gmNote: "The sphere's Region could not be moved; move it by hand." };
  }
  const label = `${item.name} (${entry.cost} ${entry.cost === 1 ? "action" : "actions"})`;
  const squares = pathSquares(path);
  const notes = [kind === "creation" ? gmNoteCreation(squares) : gmNoteOblivion(squares, combat?.round)];
  const results = [];
  const lines = [];
  let slain = 0;
  for (const victim of creaturesEntered(combat, path)) {
    const r = await resolveEntered(combat, combatant, item, entry, kind, victim, path, deps);
    lines.push(r.text);
    if (r.note) notes.push(r.note);
    if (r.slain) slain += 1;
    results.push({ targetId: victim.id, ...(r.outcome ? { outcome: r.outcome } : {}), text: r.text, tone: r.slain ? "success" : r.outcome === "failure" || r.outcome === "criticalFailure" ? "success" : "failure" });
  }
  const ownerToken = combatant.token;
  const far = ownerToken && feetBetween(cellToken(end, grid), ownerToken, grid, gridFeetOf(scene)) > sphere.flag.maxFeetFromOwner;
  let vanished = "";
  if (far) {
    const v = await vanishSphere(scene, sphere.region, { explode: true, reason: `more than ${sphere.flag.maxFeetFromOwner} feet from the pleroma` }, deps);
    vanished = `; the sphere is now more than ${sphere.flag.maxFeetFromOwner} feet from the pleroma and vanishes${v.text ? `: ${v.text}` : ""}`;
    if (v.note) notes.push(v.note);
  }
  const text = `${label}: the ${KIND_LABEL[kind]} flies ${entry.propel.moveFeet} feet (${path.length} ${path.length === 1 ? "square" : "squares"}); ${lines.join("; ") || "it enters no creature's space"}${vanished}`;
  return { performed: true, attacks: 0, text, tone: results.length ? "success" : "neutral", results, slain, gmNote: notes.join("\n") };
}

/* ---------------------------------------------------------------- Generate Sphere: the use */

/**
 * Executes a chosen Generate Sphere: re-resolves the row, posts the card and places the sphere of `candidate.effect`. `{ performed: false }` (nothing
 * spent) when the row drifted, the kind is not offered or no open square exists. Never throws.
 */
export async function executeGenerateSphere(combat, combatant, candidate, item, deps) {
  const entry = pleromaEntryFor(combatant?.actor, item, await loadPleromaTable());
  if (!entry || entry.ability !== "generateSphere" || !KINDS.includes(candidate?.effect)) return { performed: false };
  const kind = candidate.effect;
  const placed = await placeSphere(combat.scene, combatant, kind, { ...deps, params: { ...entry.sphere, dc: entry.save.dc } });
  if (!placed.placed) return { performed: false };
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2981: posting ${item.name} failed:`, err?.message ?? err);
  }
  const label = `${item.name} (${entry.cost} actions)`;
  return {
    performed: true, attacks: 0, tone: "success",
    text: `${label}: a ${KIND_LABEL[kind]} appears at (${placed.cell.gx},${placed.cell.gy}); it vanishes after 1 minute, beyond ${entry.sphere.maxFeetFromOwner} feet from the pleroma or when a sphere of that type is Generated again${kind === "creation" ? `, exploding in blinding light (DC ${entry.save.dc} Fortitude within ${entry.sphere.emanationFeet} feet or permanently Blinded)` : ", winking out"}`,
  };
}

/* ---------------------------------------------------------------- lifetime and the creation explosion */

const vanishing = new Set();

/** The combatant and combat the sphere belongs to, or null (the owner left the combat). */
function ownerOf(flag, deps) {
  for (const combat of deps.combatsOf?.() ?? []) {
    const c = Array.from(combat?.combatants ?? []).find((x) => x.id === flag.ownerCombatantId);
    if (c) return { combat, combatant: c };
  }
  return null;
}

/**
 * A sphere of creation explodes: each creature within `flag.emanationFeet` of the sphere's square with a clear line (the pleroma and its allies included, as
 * the text says) that is not immune to light effects rolls the DC Fortitude save; a failure or critical failure makes it permanently Blinded (the native
 * condition, flagged `permanentBlind`). Returns { text, blinded: [ids], affectedIds, note? }; never throws.
 */
export async function explodeCreation(cell, flag, deps) {
  const owner = ownerOf(flag, deps);
  if (!owner) return { text: "the owner is no longer in a combat", blinded: [], affectedIds: [], note: "A sphere of creation vanished with no pleroma in the combat to roll for it: each creature within 30 feet makes a DC 43 Fortitude save or is permanently Blinded; resolve it by hand." };
  const { combat, combatant } = owner;
  const item = Array.from(deps.actionItems?.(combatant.actor) ?? []).find((i) => pleromaEntryFor(combatant.actor, i, getPleromaTable())?.ability === "generateSphere");
  if (!item) return { text: "the pleroma's Generate Sphere is gone", blinded: [], affectedIds: [], note: "A sphere of creation vanished but the pleroma's Generate Sphere is no longer reviewed: each creature within 30 feet makes a DC 43 Fortitude save or is permanently Blinded; resolve it by hand." };
  const grid = gridOf(combat.scene);
  const center = cellToken(cell, grid);
  const lines = [];
  const notes = [];
  const blinded = [];
  const affectedIds = [];
  for (const victim of deps.creaturesInShapeAt(combat, center, { feet: flag.emanationFeet })) {
    const who = nameOf(victim);
    affectedIds.push(victim.id);
    try {
      if (immuneToEffectTraits(victim.actor, ["light"])) {
        lines.push(`${who} is immune to light effects`);
        continue;
      }
      const outcome = await deps.rollSave(combatant, victim, item, { save: "fortitude", dc: flag.dc, traits: ["light"], rollOptions: [] });
      if (!outcome) {
        notes.push(`${who}: no save result -- DC ${flag.dc} Fortitude or permanently Blinded; resolve by hand`);
        continue;
      }
      if (outcome !== "failure" && outcome !== "criticalFailure") {
        lines.push(`${who} ${saveVerb(outcome)} the save`);
        continue;
      }
      const applied = await deps.applyCondition(combat, victim, { slug: "blinded", value: null }, { source: combatant });
      if (applied === "negated") {
        lines.push(`${who} ${saveVerb(outcome)} the save but is not blinded`);
        continue;
      }
      try {
        await victim.actor.getCondition?.("blinded")?.setFlag?.(MODULE_ID, "permanentBlind", { sourceCombatantId: combatant.id, kind: "creation" });
      } catch (err) {
        console.warn(`${MODULE_ID} | #2981: flagging ${who}'s Blinded failed:`, err?.message ?? err);
      }
      blinded.push(victim.id);
      lines.push(`${who} ${saveVerb(outcome)} the save and is permanently Blinded`);
    } catch (err) {
      console.error(`${MODULE_ID} | #2981: the explosion on ${who} failed:`, err?.message ?? err);
      notes.push(`${who}: failed (${err?.message ?? err}) -- resolve by hand`);
    }
  }
  notes.push(...(deps.shapeGeometryNote?.(combat, combatant, center, { kind: "emanation", feet: flag.emanationFeet, name: item.name }) ?? [])); // #4306: the #4190 troop geometry, GM-only (the sphere owner or a victim may be a troop), none without one
  const text = `the sphere of creation explodes in blinding light: ${lines.join("; ") || "no creature is in the emanation"}`;
  try {
    await deps.postChat?.(`<p>${esc(text)}.</p>`);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2981: posting the explosion failed:`, err?.message ?? err);
  }
  return { text, blinded, affectedIds, ...(notes.length ? { note: notes.join("\n") } : {}) };
}

/**
 * Ends one sphere: its Region is deleted first (so a racing sweep finds nothing), then -- when `explode` and it is a sphere of creation -- the explosion
 * resolves from the square it was in. A sphere of oblivion simply disappears. Returns { removed, exploded?, text?, note? }; never throws.
 */
export async function vanishSphere(scene, region, { explode = true, reason = "" } = {}, deps = {}) {
  const flag = sphereFlagOf(region);
  if (!flag || vanishing.has(region.id)) return { removed: false };
  vanishing.add(region.id);
  try {
    const cell = sphereCell(region, gridOf(scene));
    await scene.deleteEmbeddedDocuments("Region", [region.id]);
    if (!explode || flag.kind !== "creation" || !cell) return { removed: true, exploded: false };
    const boom = await explodeCreation(cell, flag, deps);
    if (boom.note) await deps.whisperGm?.(`<p>${esc(boom.note)}</p>`);
    return { removed: true, exploded: true, reason, ...boom };
  } catch (err) {
    console.warn(`${MODULE_ID} | #2981: ending a sphere failed:`, err?.message ?? err);
    return { removed: false };
  } finally {
    vanishing.delete(region.id);
  }
}

const tokenOn = (scene, id) => (id ? scene?.tokens?.get?.(id) ?? listOf(scene?.tokens).find((t) => t?.id === id) ?? null : null);

/**
 * Ends the spheres of `scene` that are due: past `expiresAtWorldTime`, or more than `maxFeetFromOwner` from their owner's token (a vanishing sphere of
 * creation explodes). `ownerTokenId` limits the distance check to one owner (its token just moved). Returns how many ended.
 */
export async function sweepSpheres(scene, worldTime, deps = {}, { ownerTokenId = null } = {}) {
  let ended = 0;
  const grid = gridOf(scene);
  for (const { region, flag, cell } of spheresOf(scene)) {
    if (ownerTokenId && flag.ownerTokenId !== ownerTokenId) continue;
    let reason = null;
    if (!ownerTokenId && Number.isFinite(flag.expiresAtWorldTime) && flag.expiresAtWorldTime <= worldTime) reason = "1 minute has passed";
    const owner = tokenOn(scene, flag.ownerTokenId);
    // #3859: where the owner WILL be (the pending move destination over the document, which keeps the old square until the animation lands).
    if (!reason && owner && feetBetween(cellToken(cell, grid), positionOf(owner), grid, gridFeetOf(scene)) > flag.maxFeetFromOwner) reason = `more than ${flag.maxFeetFromOwner} feet from the pleroma`;
    if (!reason) continue;
    const v = await vanishSphere(scene, region, { explode: true, reason }, deps);
    if (v.removed) ended += 1;
  }
  return ended;
}

/** Removes the spheres bound to the combat when it ends, WITHOUT exploding (the module's lifetime rule: the text's vanishing conditions do not include it). */
export async function removeCombatSpheres(scene, deps = {}) {
  let removed = 0;
  for (const { region, flag } of spheresOf(scene)) {
    if (flag.endsWithCombat !== true) continue;
    const v = await vanishSphere(scene, region, { explode: false, reason: "the combat ended" }, deps);
    if (v.removed) removed += 1;
  }
  return removed;
}

/**
 * Registers the ending hooks (active GM only; module.mjs): `updateCombat` and `updateWorldTime` sweep expired and out-of-range spheres, `deleteCombat`
 * removes them without exploding, and `updateToken` re-checks the distance when an owner's token moved. A handler failure is warned, never thrown.
 */
export function registerPleromaHooks(Hooks, core = {}) {
  const isActiveGM = core.isActiveGM ?? defaultIsActiveGM;
  const worldTime = core.worldTime ?? defaultWorldTime;
  const scenesOf = core.scenesOf ?? (() => listOf(globalThis.game?.scenes));
  const deps = { ...core, isActiveGM, worldTime, scenesOf };
  const guarded = (label, fn) => async (...args) => {
    if (!isActiveGM()) return;
    try {
      await fn(...args);
    } catch (err) {
      console.warn(`${MODULE_ID} | #2981: ${label} failed:`, err?.message ?? err);
    }
  };
  Hooks.on("updateCombat", guarded("the sphere sweep", (combat) => sweepSpheres(combat?.scene, worldTime(), deps)));
  Hooks.on("updateWorldTime", guarded("the sphere sweep", async (time) => {
    for (const scene of scenesOf()) await sweepSpheres(scene, Number.isFinite(time) ? time : worldTime(), deps);
  }));
  Hooks.on("deleteCombat", guarded("the combat sphere cleanup", (combat) => removeCombatSpheres(combat?.scene, deps)));
  Hooks.on("updateToken", guarded("the sphere range check", (tokenDoc, changes) => {
    if (!isPositionChange(changes ?? {})) return undefined;
    noteArrival(tokenDoc, changes); // #3859: first, so the range check reads the destination
    return sweepSpheres(tokenDoc?.parent, worldTime(), deps, { ownerTokenId: tokenDoc?.id });
  }));
}
