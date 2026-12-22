/**
 * #3610: a reusable Tumble Through step for NPC abilities that say "attempts to Tumble Through a creature's space" (Krell's Distracting Halfling).
 * `tumbleThroughStep` runs the system's own `game.pf2e.actions.tumbleThrough` through #909's `runManeuverCheck` bridge (the action is fire-and-forget;
 * its `callback` outcome is the only completion signal). `MANEUVER_DEFS` has no `tumbleThrough` row, so the Reflex DC is passed explicitly.
 * `farSideSquare` is the nearest free square on the far side of the target within the mover's Speed. Only Krell's ability is wired here.
 * Never imports dungeon-combat.mjs (#2388).
 */
import { runManeuverCheck } from "./combat-leaves.mjs";
import { tokenCell, sceneBounds, sceneWallBlockedEdges, footprintCells } from "./combat-primitives.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs";
import { loadIncomingEndsTable, stampIncomingEnds } from "./incoming-attack-lifecycle.mjs";
import { createCopiesOnEachSegment } from "./troop-segments.mjs";
import { landSpeedFeet } from "./hazard-buffs.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Related abilities that would share this step, deliberately not wired (#3610 audit). */
export const LEFT_OUT = Object.freeze([
  { ability: "Tumble Behind (x2), Unexpected Angle, Disorienting Tumble (x2), Shadowplay and one more", reason: "attacker-side: Off-Guard against the actor's own next attack, or a different follow-up; each needs its own reviewed row, and all can reuse tumbleThroughStep" },
  { ability: "Unexpected Angle's alternative trigger (a Leap above a foe)", reason: "the module has no Leap-over trigger on the event log" },
]);

/**
 * Tumbles `combatant` through `target`'s space. `{ degree, success }` (`success` for success or critical success), or null when the check gave no outcome
 * (a timeout or a throw): the caller performs and spends nothing. `deps.runCheck` replaces `runManeuverCheck` (a test seam).
 */
export async function tumbleThroughStep(combat, combatant, target, deps = {}) {
  try {
    const runCheck = deps.runCheck ?? runManeuverCheck;
    const dc = target?.actor?.getStatistic?.("reflex")?.dc?.value;
    const outcome = await runCheck("tumbleThrough", combatant, target, { dc: Number.isFinite(dc) ? dc : null });
    if (typeof outcome !== "string") return null;
    return { degree: outcome, success: outcome === "success" || outcome === "criticalSuccess" };
  } catch (err) {
    console.error(`${MODULE_ID} | #3610: Tumble Through failed:`, err?.message ?? err);
    return null;
  }
}

const EIGHT = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

/**
 * The nearest free square on the far side of `target` from `combatant`, within `combatant`'s Speed: a square adjacent to the target whose direction from
 * the target points away from the mover (a non-negative dot product with the mover-to-target direction, and positive along at least one axis the mover
 * came from), inside the scene, not wall-blocked from the target's square and not occupied by another creature. `{ x, y }` in pixels, or null.
 */
export function farSideSquare(combat, combatant, target) {
  try {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const speedFt = landSpeedFeet(combatant.actor); // #3610 (live): the prepared system.movement.speeds.land.value
    if (!(speedFt > 0) || !combatant.token || !target?.token) return null;
    const maxSquares = Math.floor(speedFt / gridDistanceFt);
    const from = tokenCell(combatant.token, gridSize);
    const mid = tokenCell(target.token, gridSize);
    const away = { x: Math.sign(mid.gx - from.gx), y: Math.sign(mid.gy - from.gy) };
    if (!away.x && !away.y) return null;
    const bounds = sceneBounds(combat, gridSize);
    const isBlocked = sceneWallBlockedEdges(combat);
    const taken = [];
    for (const c of combat.combatants ?? []) {
      if (!c.token || c.id === combatant.id || c.isDefeated) continue;
      taken.push(...footprintCells(c.token, gridSize));
    }
    // a step is blocked when a wall crosses it; the wall predicate knows orthogonal edges only, so a diagonal counts as blocked when either L-shaped route around it is
    const stepBlocked = (a, b) => {
      if (isBlocked(a, b)) return true;
      if (a.gx === b.gx || a.gy === b.gy) return false;
      const viaX = { gx: b.gx, gy: a.gy };
      const viaY = { gx: a.gx, gy: b.gy };
      return [viaX, viaY].some((via) => isBlocked(a, via) || isBlocked(via, b));
    };
    const occupied = (cell) => taken.some((t) => t.gx === cell.gx && t.gy === cell.gy);
    let best = null;
    for (const [dx, dy] of EIGHT) {
      if (dx * away.x + dy * away.y <= 0) continue; // not on the far side
      const cell = { gx: mid.gx + dx, gy: mid.gy + dy };
      if (bounds && (cell.gx < bounds.gx0 || cell.gy < bounds.gy0 || cell.gx > bounds.gx1 || cell.gy > bounds.gy1)) continue;
      if (stepBlocked(mid, cell) || occupied(cell)) continue;
      const dist = Math.max(Math.abs(cell.gx - from.gx), Math.abs(cell.gy - from.gy));
      if (dist > maxSquares) continue;
      if (!best || dist < best.dist || (dist === best.dist && (cell.gy < best.cell.gy || (cell.gy === best.cell.gy && cell.gx < best.cell.gx)))) best = { cell, dist };
    }
    return best ? { x: best.cell.gx * gridSize, y: best.cell.gy * gridSize } : null;
  } catch {
    return null;
  }
}

// --- Krell's Distracting Halfling (#3610): the module-built defender-side effect --------------------------------------

export const DISTRACTING_HALFLING_SLUG = "effect-distracting-halfling";
/** The module's own fixed description; data/effect-incoming-attack-ends.json pins its hash (not a pack text). */
export const DISTRACTING_HALFLING_TEXT = "<p>This creature is off-guard to the next attack made against it before the start of the next turn of the creature that tumbled past it.</p>";

/**
 * The effect source for `sourceActorId`'s Distracting Halfling: a GrantItem of pf2e's Off-Guard condition (every attacker, and the condition goes with
 * the effect), expiring at the start of the source's next turn (`start` makes the system count it from the source's own initiative). Not stamped here:
 * `createDistractingEffect` stamps it from the reviewed table.
 */
export function distractingHalflingEffectSource(sourceActorId, { start = null, origin = null } = {}) {
  return {
    name: "Effect: Distracting Halfling",
    type: "effect",
    img: "systems/pf2e/icons/conditions/off-guard.webp",
    system: {
      slug: DISTRACTING_HALFLING_SLUG,
      description: { value: DISTRACTING_HALFLING_TEXT },
      duration: { value: 1, unit: "rounds", expiry: "turn-start", sustained: false },
      rules: [{ key: "GrantItem", uuid: conditionItemUuid("off-guard"), inMemoryOnly: true }],
      traits: { value: [] },
      ...(start ? { start } : {}),
      ...(origin ? { context: { origin, target: null, roll: null } } : {}),
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, endsWithCombat: true, distractingHalfling: { sourceActorId } } },
  };
}

/** Whether `actor` already carries a Distracting Halfling effect from `sourceActorId`. */
export function hasDistractingHalfling(actor, sourceActorId) {
  const effects = Array.isArray(actor?.itemTypes?.effect) ? actor.itemTypes.effect : [];
  return effects.some((e) => e?.flags?.[MODULE_ID]?.distractingHalfling?.sourceActorId === sourceActorId);
}

/** Builds, stamps (#3599) and creates the effect on every segment of `target`; true when it landed. */
export async function createDistractingEffect(combatant, item, target) {
  try {
    await loadIncomingEndsTable();
    const initiative = Number.isFinite(combatant.initiative) ? combatant.initiative : null;
    const actorId = combatant.actor?.id ?? null;
    const base = distractingHalflingEffectSource(actorId, {
      start: initiative === null ? null : { value: globalThis.game?.time?.worldTime ?? 0, initiative },
      origin: { actor: combatant.actor?.uuid ?? null, token: combatant.token?.uuid ?? null, item: item?.uuid ?? null, spellcasting: null, rollOptions: [] },
    });
    base.system.context.target = { actor: target.actor?.uuid ?? null, token: target.token?.uuid ?? null };
    const source = stampIncomingEnds(base, actorId);
    return (await createCopiesOnEachSegment(target, source)).ok;
  } catch (err) {
    console.error(`${MODULE_ID} | #3610: applying Distracting Halfling failed:`, err?.message ?? err);
    return false;
  }
}

/** Moves `combatant` to the far side of `target` (a scripted placement, `{ teleport: true }` like every module move, #141); false when no square is free. */
export async function placeBeyond(combat, combatant, target) {
  const to = farSideSquare(combat, combatant, target);
  if (!to) return false;
  try {
    await combatant.token.update({ x: to.x, y: to.y }, { teleport: true });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #3610: placing ${combatant.name} past ${target.name} failed:`, err?.message ?? err);
    return false;
  }
}

/** The event-history executor's deps for the `tumbleThenEffect` rider (the apply branch reads these three). */
export function tumbleThroughDeps(combat, combatant, item) {
  return {
    tumbleThrough: (target) => tumbleThroughStep(combat, combatant, target),
    placeBeyond: (target) => placeBeyond(combat, combatant, target),
    createTumbleEffect: (target) => createDistractingEffect(combatant, item, target),
  };
}
