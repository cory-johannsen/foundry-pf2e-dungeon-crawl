/**
 * #3472: lava damage at the start of a creature's turn (GM Core, Lava Flows: lava "emanates heat that deals minor fire damage even before
 * it comes into contact with creatures"; "immersion in lava deals massive fire damage each round"). The text gives no save, no contact
 * distance and no interval, so (owner-approved specifier calls, inside the Environmental Damage ranges) the damage is automatic, at the
 * start of the creature's turn:
 *  - heat, Minor, default 2d6 fire: a creature that walks on liquids (`walksOnLiquid`, water-walking.mjs) or has a fly Speed;
 *  - immersion, Massive, default 20d6 fire: any other creature standing in a lava square (forced in, or its Water Walk ended).
 * The dice are the world settings `lavaHeatDice` / `lavaImmersionDice` (registered in module.mjs); an invalid value falls back to the default
 * with a console warning. Fire immunity and resistance are not bypassed: the damage goes through the shared applier module.mjs passes in
 * `deps.applyDamage` (applyBasicSaveDamage, outcome "failure" = full damage, no skipIWR), so the normal IWR path decides. Heat "before
 * contact" is not automated (no distance in the text); a GM-marked area (#3385's area-damage option) is deferred.
 *
 * Leaf: imports water-walking.mjs and terrain.mjs only; never dungeon-combat.mjs (#2388). `deps` = { terrainAt, settings: {heat, immersion},
 * rollFire(formula) -> evaluated DamageRoll, applyDamage(roll, combatant, attacker), post(html) }; every dep has a default except the applier.
 */
import { walksOnLiquid } from "./water-walking.mjs";
import { terrainAt as defaultTerrainAt } from "./terrain.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const DEFAULT_HEAT_DICE = "2d6";
export const DEFAULT_IMMERSION_DICE = "20d6";
export const LAVA_HEAT_SETTING = "lavaHeatDice";
export const LAVA_IMMERSION_SETTING = "lavaImmersionDice";

const DICE_RE = /^([1-9]\d{0,2})d([2-9]|[1-9]\d{1,2})$/i;

/** A setting value as one `NdM` term (trimmed, lower-cased), else `fallback` with a console warning. Never throws. */
export function lavaDiceFrom(setting, fallback) {
  const text = typeof setting === "string" ? setting.trim() : "";
  if (DICE_RE.test(text)) return text.toLowerCase();
  console.warn(`${MODULE_ID} | #3472: the lava dice setting ${JSON.stringify(setting)} is not a single NdM term (for example 2d6); using ${fallback}`);
  return fallback;
}

/**
 * #3694: the live shape. pf2e 8.7.2 builds `system.movement.speeds.<type>.value` in prepareBaseData from the source
 * `attributes.speed` and then DELETES the prepared `system.attributes.speed` (NPCs and characters alike), so a live
 * actor has no `otherSpeeds`; a fly Speed is `movement.speeds.fly.value > 0`.
 */
const hasFlySpeed = (actor) => Number(actor?.system?.movement?.speeds?.fly?.value) > 0;

const kindSet = (kinds) => (kinds instanceof Set ? kinds : Array.isArray(kinds) ? new Set(kinds) : null);

/**
 * `{ formula, kind }` for `actor` standing on terrain `kinds` (a Set live, an Array tolerated); null with no `lava`. `dice` is
 * `{ heat, immersion }` (already validated). Heat for a liquid-walker or a flier, immersion otherwise. Never throws.
 */
export function lavaDamageFor(actor, kinds, dice = { heat: DEFAULT_HEAT_DICE, immersion: DEFAULT_IMMERSION_DICE }) {
  try {
    const set = kindSet(kinds);
    if (!set || !set.has("lava")) return null;
    if (walksOnLiquid(actor) || hasFlySpeed(actor)) return { formula: dice.heat, kind: "heat" };
    return { formula: dice.immersion, kind: "immersion" };
  } catch {
    return null;
  }
}

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function centreOf(scene, token) {
  const size = scene?.grid?.size ?? 100;
  return {
    x: (token.x ?? 0) + ((token.width ?? 1) * size) / 2,
    y: (token.y ?? 0) + ((token.height ?? 1) * size) / 2,
    elevation: token.elevation ?? 0,
  };
}

/** `pf2e.startTurn` target (active GM only, gated by the caller): damages `combatant` if its token stands on lava. Never throws. */
export async function onLavaTurnStart(combatant, deps = {}) {
  try {
    if (!combatant?.token || combatant.isDefeated || !combatant.actor) return;
    const scene = combatant.token.parent ?? combatant.scene ?? combatant.combat?.scene ?? null;
    if (!scene) return;
    const terrainAt = deps.terrainAt ?? defaultTerrainAt;
    const kinds = terrainAt(scene, centreOf(scene, combatant.token))?.kinds;
    const dice = {
      heat: lavaDiceFrom(deps.settings?.heat ?? DEFAULT_HEAT_DICE, DEFAULT_HEAT_DICE),
      immersion: lavaDiceFrom(deps.settings?.immersion ?? DEFAULT_IMMERSION_DICE, DEFAULT_IMMERSION_DICE),
    };
    const hit = lavaDamageFor(combatant.actor, kinds, dice);
    if (!hit) return;
    const roll = await deps.rollFire(hit.formula);
    await deps.applyDamage(roll, combatant, undefined);
    const what = hit.kind === "heat" ? "the heat of the lava" : "immersion in the lava";
    await deps.post?.(`<p>${esc(combatant.name ?? combatant.actor.name)} takes ${esc(hit.formula)} fire damage from ${what} (lava emanates minor fire heat at a distance the GM sets).</p>`);
  } catch (err) {
    console.error(`${MODULE_ID} | #3472: lava damage for ${combatant?.name} failed:`, err?.message ?? err);
  }
}
