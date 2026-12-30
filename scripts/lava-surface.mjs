/**
 * #3472, #3668, #3669: lava damage at the start of a creature's turn (GM Core, Lava Flows: lava "emanates heat that deals minor fire damage even before
 * it comes into contact with creatures"; "immersion in lava deals massive fire damage each round"). The text gives no save, no distance and no interval,
 * so (owner-approved specifier calls, inside the Environmental Damage ranges) the damage is automatic, at the start of the creature's turn:
 *  - immersion, Massive, default 20d6 fire: half or more of the token's squares are lava and the creature is neither airborne nor a liquid-walker;
 *  - heat, Minor, default 2d6 fire: a liquid-walker (`walksOnLiquid`, water-walking.mjs) or an AIRBORNE creature over lava, a creature in CONTACT
 *    (some, fewer than half of its squares in lava), and a creature within `lavaHeatFeet` (world setting, default 5 ft, 0 = off) of lava (proximity).
 * AIRBORNE is decided by the token's ELEVATION (> 0), never by a fly Speed (#3669): a flier at elevation 0 on lava is on it. LIVE (probe on #3668):
 * `region.testPoint` ignores the elevation of a Region that has no elevation range, so a flier at 10 ft over lava still reads "inside" the Region; the
 * lava squares are therefore read on the ground and the module itself decides airborne from `token.elevation`. The footprint is the token's whole
 * `width x height` squares, each read at its centre (#3669); the proximity measure is Chebyshev squares x `scene.grid.distance` (1 square = 5 ft),
 * and elevation does not escape the heat. A creature on lava takes ONE result, never heat plus immersion. How a creature got into the lava is not
 * tracked (state is read at turn start only). Heat (contact, proximity, a flier or walker over lava) carries the `emanation` area option
 * (`areaDamageOptionsFor`, #3385) so an area-damage weakness or resistance applies; immersion carries none.
 * The dice are the world settings `lavaHeatDice` / `lavaImmersionDice`, the reach `lavaHeatFeet` (registered in module.mjs); an invalid value falls
 * back to the default with a console warning. Fire immunity and resistance are not bypassed: the damage goes through the shared applier module.mjs
 * passes in `deps.applyFire` (applyBasicSaveDamage, outcome "failure" = full damage, no skipIWR), so the normal IWR path decides.
 *
 * Imports water-walking.mjs, terrain.mjs, area-damage-option.mjs, `footprintCells` (combat-primitives.mjs) and `elevationOf` (flyer-fall.mjs); none
 * of them imports this file and it never imports dungeon-combat.mjs (#2388). `deps` = { terrainAt, settings: {heat, immersion, heatFeet},
 * rollFire(formula) -> evaluated DamageRoll, applyFire(roll, combatant, attacker, { rollOptions }), post(html) }; every dep has a default except the applier.
 */
import { walksOnLiquid } from "./water-walking.mjs";
import { terrainAt as defaultTerrainAt } from "./terrain.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs";
import { footprintCells } from "./combat-primitives.mjs";
import { elevationOf } from "./flyer-fall.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const DEFAULT_HEAT_DICE = "2d6";
export const DEFAULT_IMMERSION_DICE = "20d6";
export const LAVA_HEAT_SETTING = "lavaHeatDice";
export const LAVA_IMMERSION_SETTING = "lavaImmersionDice";
export const LAVA_HEAT_FEET_SETTING = "lavaHeatFeet"; // #3668
export const DEFAULT_HEAT_FEET = 5;
const MAX_REACH_SQUARES = 20; // a sanity cap on the proximity search (100 ft on a 5-ft grid)

const DICE_RE = /^([1-9]\d{0,2})d([2-9]|[1-9]\d{1,2})$/i;

/** A setting value as one `NdM` term (trimmed, lower-cased), else `fallback` with a console warning. Never throws. */
export function lavaDiceFrom(setting, fallback) {
  const text = typeof setting === "string" ? setting.trim() : "";
  if (DICE_RE.test(text)) return text.toLowerCase();
  console.warn(`${MODULE_ID} | #3472: the lava dice setting ${JSON.stringify(setting)} is not a single NdM term (for example 2d6); using ${fallback}`);
  return fallback;
}

/** #3668: the reach setting as a non-negative number of feet (0 = off); anything else is 5 with a console warning. Never throws. */
export function lavaHeatFeetFrom(setting) {
  const n = typeof setting === "number" ? setting : typeof setting === "string" && setting.trim() !== "" ? Number(setting) : NaN;
  if (Number.isFinite(n) && n >= 0) return n;
  console.warn(`${MODULE_ID} | #3668: the lava heat reach setting ${JSON.stringify(setting)} is not a non-negative number of feet; using ${DEFAULT_HEAT_FEET}`);
  return DEFAULT_HEAT_FEET;
}

/** #3669: airborne by token ELEVATION (a number on the TokenDocument; `elevationOf` reads a token or its document), never by fly Speed. */
export const isAirborne = (token) => elevationOf(token) > 0;

const NO_SQUARES = Object.freeze({ total: 0, inLava: 0 });
const cellCentre = (scene, cell) => {
  const size = scene.grid?.size ?? 100;
  return { x: cell.gx * size + size / 2, y: cell.gy * size + size / 2, elevation: 0 }; // the ground: testPoint ignores elevation on a Region with no range (live)
};
const isLavaCell = (scene, cell, terrainAt) => {
  const kinds = terrainAt(scene, cellCentre(scene, cell))?.kinds;
  return kinds instanceof Set ? kinds.has("lava") : Array.isArray(kinds) ? kinds.includes("lava") : false;
};

/** `{ total, inLava }`: the token's squares (`width x height`) and how many have lava at their centre. `{0, 0}` on anything unreadable. Never throws. */
export function lavaSquaresUnder(scene, token, terrainAt = defaultTerrainAt) {
  try {
    if (!scene || !token) return NO_SQUARES;
    const cells = footprintCells(token, scene.grid?.size ?? 100);
    return { total: cells.length, inLava: cells.filter((c) => isLavaCell(scene, c, terrainAt)).length };
  } catch {
    return NO_SQUARES;
  }
}

/** Whether some square of the token is within `feet` of a lava square (Chebyshev squares x grid distance; the lava squares are found by their centres). Never throws. */
export function nearLava(scene, token, terrainAt = defaultTerrainAt, feet = DEFAULT_HEAT_FEET) {
  try {
    const per = scene?.grid?.distance || 5;
    if (!scene || !token || !Number.isFinite(feet) || feet <= 0) return false;
    const reach = Math.min(MAX_REACH_SQUARES, Math.floor(feet / per));
    if (reach < 1) return false;
    const cells = footprintCells(token, scene.grid?.size ?? 100);
    if (!cells.length) return false;
    const gx = cells.map((c) => c.gx), gy = cells.map((c) => c.gy);
    for (let y = Math.min(...gy) - reach; y <= Math.max(...gy) + reach; y++) {
      for (let x = Math.min(...gx) - reach; x <= Math.max(...gx) + reach; x++) {
        if (cells.some((c) => Math.max(Math.abs(c.gx - x), Math.abs(c.gy - y)) <= reach) && isLavaCell(scene, { gx: x, gy: y }, terrainAt)) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * `{ formula, kind }` for `actor`'s `token`, given `squares` (`lavaSquaresUnder`) and `near` (`nearLava`); null when no lava reaches it. `dice` is
 * `{ heat, immersion }` (already validated). kind: "immersion" (half or more of the squares in lava), "heat" (a liquid-walker or an airborne creature over
 * lava), "contact" (some, fewer than half), "proximity" (no square in lava but within the reach). One result only. Never throws.
 */
export function lavaDamageFor(actor, token, squares, near, dice = { heat: DEFAULT_HEAT_DICE, immersion: DEFAULT_IMMERSION_DICE }) {
  try {
    if (!actor || !squares || !(squares.total > 0)) return null;
    const flying = isAirborne(token);
    if (squares.inLava > 0) {
      if (squares.inLava * 2 >= squares.total) return flying || walksOnLiquid(actor) ? { formula: dice.heat, kind: "heat" } : { formula: dice.immersion, kind: "immersion" };
      return { formula: dice.heat, kind: flying ? "heat" : "contact" };
    }
    return near ? { formula: dice.heat, kind: "proximity" } : null;
  } catch {
    return null;
  }
}

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const CARD = {
  immersion: "immersion in the lava",
  heat: "the heat of the lava below it",
  contact: "contact with the lava (part of its space is in it)",
  proximity: "the heat of the lava nearby",
};

/** `pf2e.startTurn` target (active GM only, gated by the caller): damages `combatant` if its token stands on lava. Never throws. */
export async function onLavaTurnStart(combatant, deps = {}) {
  try {
    if (!combatant?.token || combatant.isDefeated || !combatant.actor) return;
    const scene = combatant.token.parent ?? combatant.scene ?? combatant.combat?.scene ?? null;
    if (!scene) return;
    const terrainAt = deps.terrainAt ?? defaultTerrainAt;
    const dice = {
      heat: lavaDiceFrom(deps.settings?.heat ?? DEFAULT_HEAT_DICE, DEFAULT_HEAT_DICE),
      immersion: lavaDiceFrom(deps.settings?.immersion ?? DEFAULT_IMMERSION_DICE, DEFAULT_IMMERSION_DICE),
    };
    const heatFeet = deps.settings?.heatFeet === undefined ? DEFAULT_HEAT_FEET : lavaHeatFeetFrom(deps.settings.heatFeet);
    const squares = lavaSquaresUnder(scene, combatant.token, terrainAt);
    const near = squares.inLava === 0 && heatFeet > 0 ? nearLava(scene, combatant.token, terrainAt, heatFeet) : false;
    const hit = lavaDamageFor(combatant.actor, combatant.token, squares, near, dice);
    if (!hit) return;
    const roll = await deps.rollFire(hit.formula);
    const rollOptions = hit.kind === "immersion" ? [] : areaDamageOptionsFor({ area: "emanation" }); // #3385: heat is an emanation, immersion is not an area
    await deps.applyFire(roll, combatant, undefined, { rollOptions, reactions: false }); // dmg-reaction: environment lava is terrain, not a creature's damage
    await deps.post?.(`<p>${esc(combatant.name ?? combatant.actor.name)} takes ${esc(hit.formula)} fire damage from ${CARD[hit.kind]}.</p>`);
  } catch (err) {
    console.error(`${MODULE_ID} | #3472: lava damage for ${combatant?.name} failed:`, err?.message ?? err);
  }
}
