/**
 * #2168: Walk Through the Conflagration (kineticist level 14 impulse, pf2e 8.7.2, Rage of Elements; 2 actions, fire/impulse/
 * kineticist/overflow/primal/teleportation). Pure rules, no Foundry globals:
 * "You instantly transport yourself, and any items you're wearing and holding, from your current space to a clear space within
 * 120 feet you can observe that's adjacent to an open flame or a creature taking persistent fire damage. If this would bring
 * another creature with you ... the action fails. A whorl of fire surrounds you in a 5-foot emanation either before you depart
 * or after you arrive. Each creature in the area takes (floor((level - 14)/3) + 4)d6 fire damage with a basic Reflex save
 * against your class DC. Level (+3): the fire damage increases by 1d6."
 * The reviewed text is pinned by name and description hash; a reworded feat is not offered.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

export const CONFLAGRATION_SLUG = "walk-through-the-conflagration";
export const CONFLAGRATION_HASH = "1f535871cc4696";
export const WHORL_FEET = 5;
export const RANGE_FEET = 120;
const BASE_DICE = 4;
const LEVEL_FLOOR = 14;
const HEIGHTEN_STEP = 3;

/** True when `description` is exactly the reviewed pf2e 8.7.2 text (the hash is the pin). */
export function isReviewedConflagration(description) {
  if (typeof description !== "string" || !description) return false;
  return descriptionHash(description) === CONFLAGRATION_HASH;
}

/** The text's own formula `floor((level - 14) / 3) + 4`; an unreadable level reads as the base 4. */
export function whorlDice(level) {
  if (typeof level !== "number" || !Number.isFinite(level)) return BASE_DICE;
  return Math.floor((level - LEVEL_FLOOR) / HEIGHTEN_STEP) + BASE_DICE;
}

export const whorlFormula = (level) => `${whorlDice(level)}d6`;

/**
 * True when `actor` is taking persistent fire damage: a `persistent-damage` condition item whose `system.persistent.damageType`
 * is "fire". Reads the live `itemTypes.condition` Array and the `conditions` iterable (a Set-backed collection live). Never throws.
 */
export function hasPersistentFire(actor) {
  try {
    const lists = [actor?.itemTypes?.condition, actor?.conditions];
    for (const list of lists) {
      if (!list || typeof list[Symbol.iterator] !== "function") continue;
      for (const c of list) if ((c?.slug ?? c?.system?.slug) === "persistent-damage" && c?.system?.persistent?.damageType === "fire") return true;
    }
  } catch {
    // an unreadable actor is not burning
  }
  return false;
}

/** Feet between two squares by the PF2e diagonal count (5, 10, 5, ...): `gridDistanceFt * (max + floor(min / 2))`. */
export function feetBetween(a, b, gridDistanceFt = 5) {
  const dx = Math.abs(a.gx - b.gx);
  const dy = Math.abs(a.gy - b.gy);
  return gridDistanceFt * (Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2));
}

const key = (c) => `${c.gx},${c.gy}`;

/**
 * The destination: the cell nearest `start` (feet by the diagonal count, then lowest row, then lowest column) within `rangeFeet`
 * whose `footprint` block (top-left at the cell) is free and in sight, does not cover a flame square, and is adjacent (within one
 * square of the block's edge) to a flame square or a burning creature's square. Pure over injected predicates; null when none.
 * `flameCells` / `burningCells`: `[{ gx, gy }]`; `free(cell)` / `visible(cell)` take the block's top-left cell.
 */
export function pickDestination({ start, footprint = { gw: 1, gh: 1 }, gridDistanceFt = 5, rangeFeet = RANGE_FEET, flameCells = [], burningCells = [], free = () => true, visible = () => true }) {
  if (!start || (!flameCells.length && !burningCells.length)) return null;
  const flames = new Set(flameCells.map(key));
  const anchors = new Set([...flameCells, ...burningCells].map(key));
  const { gw, gh } = footprint;
  const reach = Math.floor(rangeFeet / gridDistanceFt);
  let best = null;
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const cell = { gx: start.gx + dx, gy: start.gy + dy };
      const feet = feetBetween(start, cell, gridDistanceFt);
      if (feet > rangeFeet) continue;
      const rank = [feet, cell.gy, cell.gx];
      if (best && !isBefore(rank, best.rank)) continue;
      let onFlame = false;
      let adjacent = false;
      for (let y = cell.gy - 1; y <= cell.gy + gh; y += 1) {
        for (let x = cell.gx - 1; x <= cell.gx + gw; x += 1) {
          const inside = x >= cell.gx && x < cell.gx + gw && y >= cell.gy && y < cell.gy + gh;
          if (inside) { if (flames.has(`${x},${y}`)) onFlame = true; } else if (anchors.has(`${x},${y}`)) adjacent = true;
        }
      }
      if (onFlame || !adjacent) continue;
      if (!free(cell) || !visible(cell)) continue;
      best = { cell, rank };
    }
  }
  return best ? { ...best.cell } : null;
}

const isBefore = (a, b) => {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};

/** The GM note naming the overflow limit: the trait's consequences are not modelled (Channel Elements is never offered once the aura is gone, so deactivating it would strand the kineticist). */
export const OVERFLOW_LIMIT_NOTE = "overflow trait: aura deactivation and one-per-round not modelled; RAW: using an overflow impulse deactivates your kinetic aura until you revitalize it (typically Channel Elements), and you can use only one overflow impulse per round.";

/** The card note: the fail clause is a note only (an agent-controlled kineticist never carries a creature in this module). */
export function conflagrationNote() {
  return "If this would bring another creature with you, the action fails.";
}
