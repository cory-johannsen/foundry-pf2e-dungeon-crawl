/**
 * #3258: creatures that can stand and move on the surface of water. Pure and Foundry-free: `walksOnWater(actor)` says whether
 * a creature may treat `water` as ordinary ground in a land move (terrain-modes.mjs `buildCellCost` reads it), and
 * `lineIsAllWater(terrainContext, cells)` is the "smooth water" check Water Sprint's straight line needs (planNpcMove).
 *
 * Sources (pf2e 8.7.2): the `walkOnWater` flag npc-summon.mjs writes; the passive Water Stride (Bog Strider, Ore Louse) and
 * Water Glide (Quoppopak, Quoppopak Mummy), each pinned by slug and `descriptionHash` so a changed text turns it off; a constant
 * Water Walk spell entry (Danava Titan, Rusalka, Gogiteth, Riekanoy, Davik Nettles), by slug. The 8.7.2 packs hold no Water Walk
 * effect item, so none is matched.
 *
 * #3472: `walksOnLiquid(actor)` is the narrower "water AND other liquids" test (lava): the Water Walk spell entry ("walk on the surface of
 * water and other liquids") and the pinned passives whose own pack text says "water or other liquids" (LIQUID_PASSIVES: Bog Strider's and
 * Ore Louse's Water Stride, the Quoppopaks' Water Glide, all read from the pf2e 8.7.2 pack). The `walkOnWater` flag (Marvelous Mount) is water only. Marvelous Mount's heightened "can walk on water" is the `walkOnWater` flag; its 3rd-rank end-of-turn condition
 * ("must end its turn on solid ground or sink") is mount-sink.mjs (#3471), which clears the flag when the mount sinks.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The reviewed passives. Hashes are `descriptionHash` of the pf2e 8.7.2 pack text (Water Stride: Bog Strider, Ore Louse; Water Glide: both Quoppopaks). */
export const WATER_PASSIVES = Object.freeze([
  Object.freeze({ slug: "water-stride", descriptionHash: "1d2a1f395f16c7" }), // Bog Strider
  Object.freeze({ slug: "water-stride", descriptionHash: "0dde3dfc99a193" }), // Ore Louse
  Object.freeze({ slug: "water-glide", descriptionHash: "17c411e673f54d" }), // Quoppopak, Quoppopak Mummy
]);

/** #3472: the WATER_PASSIVES whose pack text reads "stand and move on the surface of water or other liquids without falling through" (all three, checked against pf2e 8.7.2 on 2026-12-22). */
export const LIQUID_PASSIVES = Object.freeze([...WATER_PASSIVES]);

export const WATER_WALK_SLUG = "water-walk";
/** The pack spells a constant entry "Water Walk (Constant)" (and "... (Self Only)"); an at-will or cast entry carries the same slug. */
const CONSTANT_RE = /\(Constant\)/i;

const sluggify = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** A prepared pf2e item's `slug` getter (`system.slug`, no name fallback), else `system.slug`, else the sluggified name (the passives carry no slug). */
const slugOf = (item) => item?.slug ?? item?.system?.slug ?? sluggify(item?.name);

const itemsOf = (actor) => Array.from(actor?.items?.contents ?? actor?.items ?? []);

function flagOf(actor) {
  if (typeof actor?.getFlag === "function") return actor.getFlag(MODULE_ID, "walkOnWater");
  return actor?.flags?.[MODULE_ID]?.walkOnWater;
}

const isPinnedPassive = (item, list = WATER_PASSIVES) => {
  if (item?.type !== "action") return false;
  const slug = slugOf(item);
  const hash = descriptionHash(item.system?.description?.value);
  return list.some((p) => p.slug === slug && p.descriptionHash === hash);
};

const isConstantWaterWalk = (item) => item?.type === "spell" && slugOf(item) === WATER_WALK_SLUG && CONSTANT_RE.test(String(item.name ?? ""));

/** Whether `actor` can stand and move on the surface of water. Pure; never throws; false for a missing actor. */
export function walksOnWater(actor) {
  try {
    if (!actor) return false;
    if (flagOf(actor) === true) return true;
    return itemsOf(actor).some((item) => isPinnedPassive(item) || isConstantWaterWalk(item));
  } catch {
    return false;
  }
}

/** #3472: whether `actor` can stand and move on the surface of liquids in general (lava too): a constant Water Walk entry or a LIQUID_PASSIVES passive. Never the flag. Pure; never throws. */
export function walksOnLiquid(actor) {
  try {
    if (!actor) return false;
    return itemsOf(actor).some((item) => isPinnedPassive(item, LIQUID_PASSIVES) || isConstantWaterWalk(item));
  } catch {
    return false;
  }
}

/** Kinds other than water that make a square something other than smooth water. */
const kindList = (kinds) => (kinds instanceof Set ? [...kinds] : Array.isArray(kinds) ? kinds : null);

/**
 * "Smooth water" (Water Sprint): true only when every square of every cell (under the mover's `footprint`) is water with no
 * other terrain kind, no difficult terrain and no land-scoped cost zone. `terrainContext` is makeTerrainContext's result
 * (`{ at(cell, elevation, mode) }`); fails closed (false) with no context, no cells, a failed read or an unreadable shape.
 */
export function lineIsAllWater(terrainContext, cells, { elevation = 0, footprint = { gw: 1, gh: 1 }, mode = "land" } = {}) {
  try {
    if (typeof terrainContext?.at !== "function" || !Array.isArray(cells) || !cells.length) return false;
    for (const cell of cells) {
      for (let fx = 0; fx < footprint.gw; fx += 1) {
        for (let fy = 0; fy < footprint.gh; fy += 1) {
          const t = terrainContext.at({ gx: cell.gx + fx, gy: cell.gy + fy }, elevation, mode);
          const kinds = kindList(t?.kinds);
          if (!kinds || !kinds.includes("water") || kinds.some((k) => k !== "water")) return false;
          if ((t.difficulty ?? 0) > 0) return false;
          for (const zone of t.zones ?? []) {
            if (zone?.appliesToModes?.includes(mode)) return false;
            if (zone?.levels && Number(zone.levels[mode]) > 0) return false;
          }
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}
