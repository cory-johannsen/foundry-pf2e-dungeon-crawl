/**
 * #1991: the AI's Wall of Fire (pf2e 8.7.2, rank 4): "You create either a 5-foot-thick wall of flame in a straight line up to 60 feet
 * long and 10 feet high, or a 5-foot-thick, 10-foot-radius ring of flame ... Everything on each side of the wall is Concealed from
 * creatures on the opposite side. Any creature that crosses the wall or is occupying the wall's area at the start of its turn takes
 * 4d6 fire damage. Heightened (+1) The fire damage increases by 1d6." The text has no saving throw, so the damage is flat.
 *
 * This file is the pure half (no Foundry globals except `fetch` in the loader; the Foundry half is wall-of-fire-execute.mjs): the
 * reviewed table (data/npc-wall-of-fire-table.json, pinned to the spell text by `descriptionHash`, so a changed text disables its
 * row), the geometry (the footprint rectangle, whether a point is in the wall, whether a move crosses it) and the placement search
 * (`bestWallLine`). Only the straight line is placed, along one of eight compass directions (index k is k x 45 degrees, 0 east, y down,
 * like `bestConeFacing`). A diagonal wall is eight diagonal squares long: 60 feet at the 5-10-5 diagonal count.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { pointInPolygon } from "./prose-zones.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v, min = 1) => Number.isInteger(v) && v >= min;
const DICE = /^[1-9]\d?d[1-9]\d?$/;
const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};
const sluggify = (s) => String(s ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const finite = (n) => typeof n === "number" && Number.isFinite(n);

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "slug", "descriptionHash", "lineFeet", "thicknessFeet", "heightFeet", "rangeFeet", "cost", "durationSeconds", "damage", "save", "reviewer", "approvedBy", "fixture"], "entry", p);
  if (!/^[a-z0-9-]+$/.test(String(e.key))) p.push("key must be a slug");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[a-z0-9-]+$/.test(String(e.slug))) p.push("slug must be a slug");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  for (const k of ["lineFeet", "thicknessFeet", "heightFeet", "rangeFeet"]) if (!posInt(e[k], 5)) p.push(`${k} must be an integer of at least 5`);
  if (!(posInt(e.cost) && e.cost <= 3)) p.push("cost must be 1 to 3");
  if (!posInt(e.durationSeconds)) p.push("durationSeconds must be a positive integer");
  const d = e.damage;
  if (!isObj(d)) p.push("damage must be an object");
  else {
    noExtra(d, ["formula", "type", "perRankAbove", "perRank"], "damage", p);
    if (!DICE.test(String(d.formula))) p.push("damage: formula must be dice like 4d6");
    if (!/^[a-z]+$/.test(String(d.type))) p.push("damage: type must be a damage type");
    if (!posInt(d.perRankAbove)) p.push("damage: perRankAbove must be a positive integer");
    if (!DICE.test(String(d.perRank))) p.push("damage: perRank must be dice like 1d6");
  }
  if (e.save !== null) p.push("save must be null (the spell text has no saving throw)");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  if (!isStr(e.approvedBy)) p.push("approvedBy required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors data/schema/npc-wall-of-fire-table.schema.json. */
export function validateWallTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.slug}|${e.descriptionHash}`;
    if (pins.has(pin)) return problems.push(`${where}: duplicate slug and descriptionHash`);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no wall is offered); failures are not cached. */
export async function loadWallTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-wall-of-fire-table.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateWallTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1991: skipping Wall of Fire table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1991: Wall of Fire table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadWallTable` has resolved. */
export const getWallTable = () => TABLE_CACHE ?? [];

/** Test seam: replaces (or clears, with null) the cached table. */
export function setWallTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose slug and description hash both match `spell`, or null (a changed text, another spell or no table). */
export function wallEntryFor(spell, table = getWallTable()) {
  if (!spell || !Array.isArray(table) || !table.length) return null;
  const slug = typeof spell.slug === "string" && spell.slug ? spell.slug : sluggify(spell.name);
  const hash = descriptionHash(spell.system?.description?.value);
  return table.find((e) => e.slug === slug && e.descriptionHash === hash) ?? null;
}

/** Direction `k` (0 to 7, k x 45 degrees, 0 east, y down) as a unit vector. */
export function directionVector(k) {
  const rad = (k * Math.PI) / 4;
  const round = (n) => (Math.abs(n) < 1e-12 ? 0 : n);
  return { dx: round(Math.cos(rad)), dy: round(Math.sin(rad)) };
}

/** The footprint of a wall: the rectangle around the centre-line `a` to `b`, `thicknessPx` thick, as 4 points. */
export function wallPolygon(a, b, thicknessPx) {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = (-(b.y - a.y) / len) * (thicknessPx / 2);
  const ny = ((b.x - a.x) / len) * (thicknessPx / 2);
  return [{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }];
}

/** Whether `point` ({ x, y } pixels) at token `elevation` (feet) is in the wall: inside the footprint and below the wall's top (`baseElevation + heightFeet`). */
export function inWall(point, wall, elevation = 0) {
  if (!point || !wall?.polygon) return false;
  const top = (wall.baseElevation ?? 0) + (wall.heightFeet ?? 10);
  if ((Number(elevation) || 0) >= top) return false;
  return pointInPolygon(point, wall.polygon);
}

const orient = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
const onSeg = (p, q, r) => Math.min(p.x, q.x) - 1e-9 <= r.x && r.x <= Math.max(p.x, q.x) + 1e-9 && Math.min(p.y, q.y) - 1e-9 <= r.y && r.y <= Math.max(p.y, q.y) + 1e-9;
function segmentsIntersect(p1, p2, p3, p4) {
  const d1 = orient(p3, p4, p1);
  const d2 = orient(p3, p4, p2);
  const d3 = orient(p1, p2, p3);
  const d4 = orient(p1, p2, p4);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return (Math.abs(d1) < 1e-9 && onSeg(p3, p4, p1)) || (Math.abs(d2) < 1e-9 && onSeg(p3, p4, p2)) || (Math.abs(d3) < 1e-9 && onSeg(p1, p2, p3)) || (Math.abs(d4) < 1e-9 && onSeg(p1, p2, p4));
}

/**
 * Whether a move from `pre` to `post` (centres, pixels) crosses the wall. The text: "Any creature that crosses the wall or is occupying the
 * wall's area at the start of its turn takes 4d6 fire damage". A move that ENTERS the footprint (outside to inside) or passes THROUGH it (both
 * ends outside, the segment meets the footprint) crosses; a plain EXIT (inside to outside) never passes through the wall, so it does not, and a
 * move from inside to inside does not either. A creature at or above the wall's top (`elevation`, feet) and a teleport cross nothing. Only the
 * two end positions are known, so a creature that crosses and returns within one move is not caught.
 */
export function crossesWall(pre, post, wall, { elevation = 0, teleport = false } = {}) {
  if (teleport || !pre || !post || !wall?.polygon) return false;
  if ((Number(elevation) || 0) >= (wall.baseElevation ?? 0) + (wall.heightFeet ?? 10)) return false;
  if (pointInPolygon(pre, wall.polygon)) return false; // starts inside: a plain exit or an inside-to-inside move
  const poly = wall.polygon;
  return poly.some((p, i) => segmentsIntersect(pre, post, p, poly[(i + 1) % poly.length])); // enters (the segment ends inside the footprint) or passes through
}

/** The damage roll formula for a wall cast at `rank`: the row's dice plus `perRank` for each rank above `perRankAbove`, as `(<dice>)[<type>]`. */
export function wallDamageFormula(entry, rank) {
  const [base, sides] = String(entry.damage.formula).split("d").map(Number);
  const [stepDice] = String(entry.damage.perRank).split("d").map(Number);
  const above = Math.max(0, (finite(Number(rank)) ? Number(rank) : entry.damage.perRankAbove) - entry.damage.perRankAbove);
  return `(${base + above * stepDice}d${sides})[${entry.damage.type}]`;
}

const centreOf = (token, gridSize) => ({ x: token.x + ((token.width ?? 1) * gridSize) / 2, y: token.y + ((token.height ?? 1) * gridSize) / 2 });
const elevationOf = (token) => (finite(Number(token?.elevation)) ? Number(token.elevation) : 0);
/** PF2e distance between two squares in feet: every second diagonal costs double (5-10-5). */
const squareFeet = (dx, dy, gridDistance) => gridDistance * (Math.max(Math.abs(dx), Math.abs(dy)) + Math.floor(Math.min(Math.abs(dx), Math.abs(dy)) / 2));

/** The wall from start square `sq` along direction `k`: `{ a, b, polygon }` (a is the near end, half a step behind the square's centre). */
export function wallFrom(sq, k, entry, gridSize, gridDistance) {
  const { dx, dy } = directionVector(k);
  const diagonal = k % 2 === 1;
  const step = diagonal ? gridSize * Math.SQRT2 : gridSize;
  const steps = diagonal ? Math.floor(entry.lineFeet / gridDistance / 1.5) : Math.floor(entry.lineFeet / gridDistance);
  const c = { x: (sq.gx + 0.5) * gridSize, y: (sq.gy + 0.5) * gridSize };
  const a = { x: c.x - (dx * step) / 2, y: c.y - (dy * step) / 2 };
  const b = { x: a.x + dx * step * steps, y: a.y + dy * step * steps };
  return { a, b, polygon: wallPolygon(a, b, (entry.thicknessFeet / gridDistance) * gridSize) };
}

/**
 * The best placement of the wall: of every (start square, direction) the highest `enemiesSeparated + enemiesInWall - 2 * alliesInWall`.
 * `caster`, `enemies` and `allies` are combatant-like `{ id, token }`; `startSquares` are `{ gx, gy }`, kept when within `entry.rangeFeet` of
 * the caster and (when `hasLineOfSight(square)` is given) in its line of sight. An enemy is separated when it and the caster are on
 * opposite sides of the centre-line and the enemy's projection falls within the line; "in the wall" is its centre inside the footprint
 * (below the wall's top). The caster counts as an ally when inside. A placement that separates and catches no enemy, or catches an ally
 * and no enemy in the wall, is rejected. Ties: the midpoint nearest the enemy closest to the caster, then the lowest direction, then the
 * lowest start square (row, then column). Null when nothing is acceptable.
 */
export function bestWallLine({ caster, enemies = [], allies = [], startSquares = [], entry, gridSize = 100, gridDistance = 5, hasLineOfSight = null } = {}) {
  if (!caster?.token || !entry || !enemies.length) return null;
  const me = centreOf(caster.token, gridSize);
  const base = elevationOf(caster.token);
  const foes = enemies.filter((e) => e?.token).map((e) => ({ at: centreOf(e.token, gridSize), elevation: elevationOf(e.token) }));
  if (!foes.length) return null;
  const friends = allies.filter((a) => a?.token && a.id !== caster.id).map((a) => ({ at: centreOf(a.token, gridSize), elevation: elevationOf(a.token) }));
  friends.push({ at: me, elevation: base }); // the caster counts as an ally when inside
  const closest = foes.reduce((x, y) => (Math.hypot(y.at.x - me.x, y.at.y - me.y) < Math.hypot(x.at.x - me.x, x.at.y - me.y) ? y : x));
  const casterCell = { gx: Math.floor(me.x / gridSize), gy: Math.floor(me.y / gridSize) };
  const seen = new Set();
  let best = null;
  for (const sq of startSquares) {
    if (!sq || !finite(sq.gx) || !finite(sq.gy)) continue;
    const key = `${sq.gx},${sq.gy}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (squareFeet(sq.gx - casterCell.gx, sq.gy - casterCell.gy, gridDistance) > entry.rangeFeet) continue;
    if (typeof hasLineOfSight === "function" && !hasLineOfSight({ gx: sq.gx, gy: sq.gy })) continue;
    for (let k = 0; k < 8; k += 1) {
      const { a, b, polygon } = wallFrom(sq, k, entry, gridSize, gridDistance);
      const wall = { a, b, polygon, baseElevation: base, heightFeet: entry.heightFeet };
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const ux = (b.x - a.x) / len;
      const uy = (b.y - a.y) / len;
      const side = (p) => ux * (p.y - a.y) - uy * (p.x - a.x);
      const along = (p) => ux * (p.x - a.x) + uy * (p.y - a.y);
      const casterSide = side(me);
      const enemiesSeparated = foes.filter((f) => casterSide * side(f.at) < -1e-9 && along(f.at) >= 0 && along(f.at) <= len).length;
      const enemiesInWall = foes.filter((f) => inWall(f.at, wall, f.elevation)).length;
      const alliesInWall = friends.filter((f) => inWall(f.at, wall, f.elevation)).length;
      if (enemiesSeparated + enemiesInWall === 0) continue;
      if (alliesInWall > 0 && enemiesInWall === 0) continue;
      const score = enemiesSeparated + enemiesInWall - 2 * alliesInWall;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const midGap = Math.hypot(mid.x - closest.at.x, mid.y - closest.at.y);
      const cand = { start: { gx: sq.gx, gy: sq.gy }, dir: k, a, b, polygon, score, enemiesSeparated, enemiesInWall, alliesInWall, baseElevation: base, midGap };
      if (!best || beats(cand, best)) best = cand;
    }
  }
  if (!best) return null;
  const { midGap, ...result } = best;
  return result;
}

function beats(x, y) {
  if (x.score !== y.score) return x.score > y.score;
  if (Math.abs(x.midGap - y.midGap) > 1e-6) return x.midGap < y.midGap;
  if (x.dir !== y.dir) return x.dir < y.dir;
  if (x.start.gy !== y.start.gy) return x.start.gy < y.start.gy;
  return x.start.gx < y.start.gx;
}
