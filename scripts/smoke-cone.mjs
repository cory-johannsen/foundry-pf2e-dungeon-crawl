/**
 * #2418: the Tor Linnorm's Pyroclastic Breath leaves its cone covered in smoke (pf2e 8.7.2): "At the start of the tor linnorm's next
 * turn, the area of the Pyroclastic Breath is covered in thick, scorching smoke ... an additional 10d6 fire damage to all creatures in
 * the area (basic Reflex DC 46). A creature that spends an entire round in the smoke with open eyes must succeed at a Fortitude DC 44
 * save or be Blinded for 1 minute. The smoke dissipates after 1 minute."
 *
 * This file is the pure half: the reviewed table (data/npc-smoke-cones.json, pinned to the item text by `descriptionHash`, so a changed
 * text disables its entry), the cone geometry, and the Region data. The spell-Region machinery (spell-region.mjs) cannot place a cone
 * (`spellRegionShape` knows a burst, cylinder and emanation, and `placeSpellRegion` needs a spell item), so the smoke builds its own
 * Region from the breath's own placement and writes the SAME module flag (`spellRegion`: castKey, expiresAtWorldTime, endsWithCombat),
 * which makes the existing expiry sweep and combat-end removal delete it. Its own record sits beside it (`smoke`).
 *
 * The cone shape is pf2e's own cone Region shape (pf2e.mjs `shapeDataFromEffectArea`: `{ type: "cone", angle: 90, radius, x, y }`) plus the
 * rotation. Pure: no Foundry globals except `fetch` in the loader.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { MODULE_ID, SPELL_REGION_FLAG } from "./spell-region.mjs";

export const SMOKE_FLAG = "smoke";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cone", "smoke", "reviewer", "fixture"], "entry", p);
  if (!/^smoke-cone\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be smoke-cone|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!isObj(e.cone)) p.push("cone must be an object");
  else {
    noExtra(e.cone, ["distanceFeet", "angle"], "cone", p);
    if (!(posInt(e.cone.distanceFeet) && e.cone.distanceFeet >= 5)) p.push("cone: distanceFeet must be an integer of at least 5");
    if (!(posInt(e.cone.angle) && e.cone.angle <= 180)) p.push("cone: angle must be an integer from 1 to 180");
  }
  const s = e.smoke;
  if (!isObj(s)) p.push("smoke must be an object");
  else {
    noExtra(s, ["damage", "type", "reflexDc", "fortitudeDc", "blindSeconds", "durationSeconds"], "smoke", p);
    if (!/^[1-9]\d?d[1-9]\d?$/.test(String(s.damage))) p.push("smoke: damage must be dice like 10d6");
    if (!/^[a-z]+$/.test(String(s.type))) p.push("smoke: type must be a damage type");
    for (const k of ["reflexDc", "fortitudeDc", "blindSeconds", "durationSeconds"]) if (!posInt(s[k])) p.push(`smoke: ${k} must be a positive integer`);
  }
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors data/schema/npc-smoke-cones.schema.json. */
export function validateSmokeTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no smoke is recorded); failures are not cached. */
export async function loadSmokeTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-smoke-cones.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateSmokeTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2418: skipping smoke-cone table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2418: smoke-cone table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadSmokeTable` has resolved. */
export const getSmokeTable = () => TABLE_CACHE ?? [];

/** Test seam: replaces (or clears, with null) the cached table. */
export function setSmokeTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function smokeEntryFor(item, table = getSmokeTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

const finite = (n) => typeof n === "number" && Number.isFinite(n);

/**
 * Whether `point` lies in the cone `{ x, y, radius, angle, rotation }` (pixels, degrees; the same fields as the Region's cone shape: a
 * wedge of `angle` degrees centred on `rotation`, reaching `radius` from `(x, y)`). The origin counts as inside. False for unreadable data.
 */
export function coneContains(cone, point) {
  if (!cone || !point || ![cone.x, cone.y, cone.radius, cone.angle, point.x, point.y].every(finite)) return false;
  const dx = point.x - cone.x;
  const dy = point.y - cone.y;
  if (Math.hypot(dx, dy) > cone.radius + 1e-6) return false;
  if (dx === 0 && dy === 0) return true;
  const towards = (Math.atan2(dy, dx) * 180) / Math.PI;
  let off = Math.abs(towards - (finite(cone.rotation) ? cone.rotation : 0)) % 360;
  if (off > 180) off = 360 - off;
  return off <= cone.angle / 2 + 1e-6;
}

/** The cone the breath covered: its origin (the breather's token centre), the direction towards the aimed creature and the entry's size, in pixels and degrees (as `computeConePlacements` aims it). Null when a coordinate is unreadable. */
export function coneFromPlacement(entry, originPx, aimPx, gridSize, gridDistance = 5) {
  if (!entry?.cone || ![originPx?.x, originPx?.y, aimPx?.x, aimPx?.y, gridSize].every(finite) || !(gridSize > 0)) return null;
  const radius = (entry.cone.distanceFeet / (gridDistance > 0 ? gridDistance : 5)) * gridSize;
  return { x: originPx.x, y: originPx.y, radius, angle: entry.cone.angle, rotation: (Math.atan2(aimPx.y - originPx.y, aimPx.x - originPx.x) * 180) / Math.PI };
}

/**
 * The record of one smoke: the module's `spellRegion` flag (so the existing sweep and combat-end removal delete it) and the `smoke`
 * record the executors read. The smoke ends with the combat like every module Region of a minute or less.
 */
export function buildSmokeRecord(entry, combatant, item, worldTime, castKey) {
  return {
    [SPELL_REGION_FLAG]: { castKey, expiresAtWorldTime: (Number(worldTime) || 0) + entry.smoke.durationSeconds, endsWithCombat: true },
    [SMOKE_FLAG]: {
      sourceCombatantId: combatant?.id ?? null,
      itemId: item?.id ?? null,
      itemName: item?.name ?? entry.name,
      dcReflex: entry.smoke.reflexDc,
      dcFortitude: entry.smoke.fortitudeDc,
      damage: entry.smoke.damage,
      type: entry.smoke.type,
      blindSeconds: entry.smoke.blindSeconds,
      blastDone: false,
      insideSince: {},
    },
  };
}

/** The Region creation data for one smoke: the cone shape and the module flags. */
export function buildConeRegionData({ cone, record, name }) {
  return {
    name,
    shapes: [{ type: "cone", x: cone.x, y: cone.y, radius: cone.radius, angle: cone.angle, rotation: cone.rotation, hole: false }],
    visibility: globalThis.CONST?.REGION_VISIBILITY?.ALWAYS ?? 2,
    highlightMode: "coverage",
    displayMeasurements: true,
    flags: { [MODULE_ID]: structuredClone(record) },
  };
}
