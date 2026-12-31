/**
 * #2168: Walk Through the Conflagration on an agent-controlled kineticist -- the vocabulary entries (one per whorl timing), the
 * destination search over the scene's open flames and burning creatures, and the executor (the real displace move, the 5-foot
 * fire whorl through the save helpers dungeon-combat.mjs hands in). The rules are in conflagration-walk.mjs (pure); this is the
 * Foundry layer. Never imports dungeon-combat.mjs: the save and damage helpers arrive as `deps`.
 */
import { segmentViews, segmentLabel } from "./troop-segments.mjs"; // #4393
import { parseTargetedFeat } from "./feat-action-shapes.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import {
  findFeatItem, kineticImpulseRequirementsHold, tokenCell, sceneBounds, sceneWallBlockedEdges, cellOccupied, positionAt, footprintCells, footprintGapSquares,
} from "./combat-primitives.mjs";
import { featGatingTraits, targetedActionUsable, forbiddenCellChecker } from "./combat-leaves.mjs";
import { otherCombatantFootprints } from "./combat-leaves-3.mjs";
import { hasLineOfSight as sightLineClear } from "./pathfinding.mjs";
import { footprint } from "./placement.mjs";
import { fireSourcesOnScene } from "./fire-sources.mjs";
import { classDcOf } from "./feat-action-sequences.mjs";
import { isOverflowImpulseItem, overflowAvailable } from "./kinetic-overflow.mjs"; // #2915: one overflow impulse per round
import {
  CONFLAGRATION_SLUG, RANGE_FEET, WHORL_FEET, hasPersistentFire, pickDestination, whorlDice, whorlFormula, conflagrationNote,
} from "./conflagration-walk.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const WHORLS = Object.freeze({ depart: "before departing", arrive: "after arriving" });
const SAVE_WORDS = Object.freeze({ criticalSuccess: "critical success (no damage)", success: "success (half damage)", failure: "failure (full damage)", criticalFailure: "critical failure (double damage)" });
const REFLEX_ROLL_TRAITS_FALLBACK = Object.freeze(["fire", "impulse", "kineticist"]);

const cellKey = (c) => `${c.gx},${c.gy}`;
const cellOfPixel = (v, gridSize) => Math.floor(v / gridSize + 1e-6);
const spanOf = (n) => Math.max(1, Math.ceil((n ?? 1) - 1e-6));

/** The squares a lit fire source covers: a Region's listed cells, else its width x height box. Read-only. */
function sourceCells(source, gridSize) {
  if (Array.isArray(source.cells)) return source.cells;
  const x0 = cellOfPixel(source.position?.x ?? 0, gridSize);
  const y0 = cellOfPixel(source.position?.y ?? 0, gridSize);
  const out = [];
  for (let gx = x0; gx < x0 + spanOf(source.width); gx += 1) for (let gy = y0; gy < y0 + spanOf(source.height); gy += 1) out.push({ gx, gy });
  return out;
}

/** `{ descriptor }` when `item` is the reviewed Walk Through the Conflagration and `actor` may use it now, else null. Never throws. */
function conflagrationNow(actor, item, turnState, { assumeAura = false } = {}) {
  try {
    if (item?.slug !== CONFLAGRATION_SLUG) return null;
    const descriptor = parseTargetedFeat(item);
    if (descriptor?.shape !== "conflagration" || !targetedActionUsable(actor, item, descriptor, turnState)) return null;
    if (!kineticImpulseRequirementsHold(actor, descriptor, { assumeAura })) return null;
    // #2915: one overflow impulse per round, even after the aura is revitalized (as Clear as Air).
    if (isOverflowImpulseItem(item) && !overflowAvailable(actor, globalThis.game?.combat?.round ?? actor?.combat?.round)) return null;
    return { descriptor };
  } catch {
    return null;
  }
}

/**
 * The destination square for `combatant` now, or null: a free square within 120 feet, in sight (a clear line over the scene's
 * walls, this module's reading of "you can observe"), adjacent to a lit open flame (the scene's fire-source registry) or to
 * another creature taking persistent fire damage. Never throws.
 */
export function conflagrationDestination(combat, combatant) {
  try {
    const token = combatant?.token;
    if (!combat?.scene || !token) return null;
    const gridSize = combat.scene.grid?.size ?? 100;
    const gridDistanceFt = combat.scene.grid?.distance ?? 5;
    const start = tokenCell(token, gridSize);
    const fp = footprint(token, gridSize);
    const flameCells = fireSourcesOnScene(combat.scene).filter((s) => s.lit !== false).flatMap((s) => sourceCells(s, gridSize));
    const burningCells = [...(combat.combatants ?? [])]
      .filter((c) => c && c.id !== combatant.id && !c.isDefeated && c.token && hasPersistentFire(c.actor))
      .flatMap((c) => footprintCells(c.token, gridSize));
    if (!flameCells.length && !burningCells.length) return null;
    const bounds = sceneBounds(combat, gridSize);
    const occupants = otherCombatantFootprints(combat, combatant, gridSize);
    const isForbidden = forbiddenCellChecker(combat, token);
    const walls = sceneWallBlockedEdges(combat);
    return pickDestination({
      start, footprint: fp, gridDistanceFt, rangeFeet: RANGE_FEET, flameCells, burningCells,
      free: (cell) => {
        if (bounds && (cell.gx < bounds.gx0 || cell.gy < bounds.gy0 || cell.gx + fp.gw - 1 > bounds.gx1 || cell.gy + fp.gh - 1 > bounds.gy1)) return false;
        return !cellOccupied(cell, occupants, fp) && !isForbidden?.(cell, fp);
      },
      visible: (cell) => sightLineClear(start, cell, walls),
    });
  } catch (err) {
    console.warn(`${MODULE_ID} | #2168: the Walk Through the Conflagration destination search failed:`, err?.message ?? err);
    return null;
  }
}

/** The Walk Through the Conflagration vocabulary entries (none, or two: whorl before departing / after arriving) for a character kineticist. */
export function computeConflagrationEntries(combat, combatant, turnState, { assumeAura = false } = {}) {
  const actor = combatant?.actor;
  if (actor?.type !== "character" || !combatant?.token) return [];
  const entries = [];
  for (const item of [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])]) {
    const now = conflagrationNow(actor, item, turnState, { assumeAura });
    if (!now) continue;
    const cell = conflagrationDestination(combat, combatant);
    if (!cell) continue;
    for (const [whorl, when] of Object.entries(WHORLS)) {
      entries.push({
        itemId: item.id, slug: `${item.slug}:${whorl}`, baseSlug: item.slug, name: item.name, cost: now.descriptor.cost, traits: featGatingTraits(item),
        choice: { value: whorl, label: when }, cell,
        effectSummary: `teleport up to 120 ft beside an open flame or a creature taking persistent fire damage; a ${WHORL_FEET}-ft fire whorl (${whorlFormula(actor.level)}, basic Reflex) ${when}`,
      });
    }
  }
  return entries;
}

/**
 * #2168: the entries Channel Elements would unlock (the probe kinetic-aura-unlock.mjs registers): the walk as if the aura were up,
 * for the actor's own combatant in its combat (`actor.combat`, else the world's). A spent overflow round (one overflow impulse per
 * round, #2915) offers nothing, as for Clear as Air. Every entry requires the aura. Never throws.
 */
export function computeConflagrationUnlockEntries(actor, turnState) {
  try {
    const combat = actor?.combat ?? globalThis.game?.combat;
    const combatant = [...(combat?.combatants ?? [])].find((c) => c?.actor === actor || (c?.actor?.id && c.actor.id === actor?.id));
    if (!combat || !combatant) return [];
    return computeConflagrationEntries(combat, combatant, turnState, { assumeAura: true }).map((e) => ({ ...e, requires: [{ type: "auraActive" }] }));
  } catch {
    return [];
  }
}

/** The combatants a 5-foot emanation centred on `center` (a token-like `{ x, y, width, height }`) reaches: adjacent, alive, with a clear line, never `self`. */
function whorlTargets(combat, self, center, gridSize, walls) {
  const centerCell = tokenCell(center, gridSize);
  return [...(combat.combatants ?? [])].filter((c) => c && c.id !== self.id).flatMap((c) => segmentViews(c)).filter((c) => { // #4393: a troop is one target PER SEGMENT, each tested by its own token
    if (!c || c.isDefeated || !c.token) return false;
    const gap = footprintGapSquares(center, c.token, gridSize);
    if (Math.max(gap.dx, gap.dy) > WHORL_FEET / (combat.scene?.grid?.distance ?? 5)) return false;
    return sightLineClear(centerCell, tokenCell(c.token, gridSize), walls);
  });
}

/** One damage roll for the whole area, each creature's basic Reflex save against the class DC. Returns one line per creature. */
async function runWhorl(combat, combatant, item, center, { dc, deps, gridSize, walls }) {
  const lines = [];
  const targets = whorlTargets(combat, combatant, center, gridSize, walls);
  if (!targets.length) return lines;
  const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll") ?? globalThis.CONFIG?.Dice?.rolls?.[0];
  const roll = new DamageRollClass(`${whorlDice(combatant.actor.level)}d6[fire]`);
  await roll.evaluate();
  const traits = [...(item.system?.traits?.value ?? REFLEX_ROLL_TRAITS_FALLBACK)];
  for (const target of targets) {
    try {
      const outcome = await deps.rollNpcAbilitySave(combatant, target, item, { save: "reflex", dc, traits, rollOptions: [], area: { origin: tokenCell(center, gridSize), shape: "emanation" } });
      if (!outcome) {
        lines.push(`${segmentLabel(target)}${target.name}: no save result, apply the fire damage by hand`);
        continue;
      }
      await deps.applyBasicSaveDamage(roll, outcome, target, combatant, { rollOptions: areaDamageOptionsFor({ area: "emanation" }) }); // #3385: the whorl is an emanation
      lines.push(`${segmentLabel(target)}${target.name}: ${SAVE_WORDS[outcome] ?? outcome}`);
    } catch (err) {
      console.error(`${MODULE_ID} | #2168: the whorl against ${target?.name} failed:`, err?.message ?? err);
      lines.push(`${target?.name}: the whorl failed, apply it by hand`);
    }
  }
  return lines;
}

/**
 * Re-resolves the feat and the destination from the live board (a stale pick spends nothing), then: depart runs the whorl
 * around the origin and displaces the token; arrive displaces first and runs the whorl around the destination (a failed move
 * deals no whorl and spends nothing). A displace move is a teleport: no movement reactions. `{ performed, attacks: 0, text, tone }`.
 */
export async function executeConflagrationFeat(combat, combatant, candidate, deps = {}) {
  const actor = combatant?.actor;
  const item = findFeatItem(actor, candidate?.itemId);
  const whorl = candidate?.choice?.value;
  if (!item || !Object.hasOwn(WHORLS, whorl) || typeof deps.rollNpcAbilitySave !== "function" || typeof deps.applyBasicSaveDamage !== "function") return { performed: false };
  if (!conflagrationNow(actor, item, { actionsRemaining: Infinity })) return { performed: false };
  const dc = classDcOf(actor);
  if (!Number.isFinite(dc)) return { performed: false };
  const cell = conflagrationDestination(combat, combatant);
  if (!cell) return { performed: false };
  const gridSize = combat.scene?.grid?.size ?? 100;
  const walls = sceneWallBlockedEdges(combat);
  const token = combatant.token;
  const ctx = { dc, deps, gridSize, walls };
  const dest = positionAt(cell, token, gridSize);
  const here = { x: token.x, y: token.y, width: token.width, height: token.height };
  const moveTo = async () => token.move({ x: dest.x, y: dest.y, action: "displace" });
  let lines = [];
  let moved = true;
  if (whorl === "depart") {
    lines = await runWhorl(combat, combatant, item, here, ctx);
    try {
      await moveTo();
    } catch (err) {
      moved = false;
      console.error(`${MODULE_ID} | #2168: the teleport failed after the whorl:`, err?.message ?? err);
    }
  } else {
    try {
      await moveTo();
    } catch (err) {
      console.error(`${MODULE_ID} | #2168: the teleport failed, nothing is spent:`, err?.message ?? err);
      return { performed: false };
    }
    lines = await runWhorl(combat, combatant, item, { ...dest, width: token.width, height: token.height }, ctx);
  }
  const head = moved
    ? `${item.name}: teleports to (${cell.gx}, ${cell.gy}); a fire whorl ${WHORLS[whorl]} (${whorlFormula(actor.level)} fire, basic Reflex DC ${dc})`
    : `${item.name}: the teleport failed after the fire whorl ${WHORLS[whorl]} (${whorlFormula(actor.level)} fire, basic Reflex DC ${dc})`;
  const body = lines.length ? `: ${lines.join("; ")}` : ", no creature in the area";
  return { performed: true, attacks: 0, text: `${head}${body}. ${conflagrationNote()}`, tone: moved ? "success" : "failure" };
}
