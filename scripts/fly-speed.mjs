// #3696: whether a creature has a fly Speed of its own. Leaf: imports nothing.
// Live shape: a prepared actor carries every Speed (innate, and any granted by a BaseSpeed rule) at
// `system.movement.speeds.<type>.value`; `system.attributes.speed` is undefined on a live NPC. A compendium-shaped actor
// (a test, or an actor not yet prepared) has only `_source.system.attributes.speed.otherSpeeds` ([{ type, value }]).

/** True when `actor` has a fly Speed above 0 from any source. Prepared data is authoritative; the source `otherSpeeds` is read only when there is no prepared `movement.speeds`. Never throws. */
export function hasFlySpeed(actor) {
  try {
    const speeds = actor?.system?.movement?.speeds;
    if (speeds && typeof speeds === "object") return Number(speeds.fly?.value) > 0;
    return (actor?._source?.system?.attributes?.speed?.otherSpeeds ?? []).some((sp) => sp?.type === "fly");
  } catch {
    return false;
  }
}
