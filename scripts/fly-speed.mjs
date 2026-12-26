// #3696: whether a creature has a fly Speed of its own; #3775: the ONE reader of it (npc-carry.mjs and called-shot.mjs used private copies). Leaf: imports nothing.
// Live shape: a prepared actor carries every Speed (innate, and any granted by a BaseSpeed rule) at
// `system.movement.speeds.<type>.value`; `system.attributes.speed` is undefined on a live NPC. A compendium-shaped actor
// (a test, or an actor not yet prepared) has only `attributes.speed.otherSpeeds` ([{ type, value }]), on `_source.system` or on a plain pack-shaped `system`.

/** The creature's fly Speed in feet, 0 when it has none: the prepared `system.movement.speeds.fly.value` when `movement.speeds` exists (prepared data is authoritative, a
 * rule-granted Speed shows there), else the source `otherSpeeds` fly entry's numeric `value`. A value that is missing or not a positive number reads 0. Never throws. */
export function flySpeedOf(actor) {
  try {
    const speeds = actor?.system?.movement?.speeds;
    const raw = speeds && typeof speeds === "object" ? speeds.fly?.value : ((actor?._source?.system?.attributes?.speed ?? actor?.system?.attributes?.speed)?.otherSpeeds ?? []).find((sp) => sp?.type === "fly")?.value;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** True when `actor` has a fly Speed above 0 from any source. Never throws. */
export function hasFlySpeed(actor) {
  return flySpeedOf(actor) > 0;
}
