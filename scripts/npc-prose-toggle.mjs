/**
 * #984: flips a prose-table ability's own on/off state.
 *
 * Preferred mechanism: PF2e's own `actor.toggleRollOption(domain, option,
 * itemId, value)` for an ability whose item already carries a toggleable
 * `RollOption` rule element (Go Dark's go-dark, Conjure Storm's
 * conjure-storm). The system then grants/revokes the condition or activates
 * the aura itself, so turning it off the same way keeps the roll option and
 * everything it drives in sync (never remove the system-granted condition by
 * hand). Fallback (`toggleVia.kind === "manual"`): the entry's own
 * `applyCondition` steps with `duration: "untilToggledOff"` are applied and
 * reversed here. Zones are not touched here; the executor creates and removes
 * them (prose-zones.mjs).
 */

export async function toggleProseEntry(actor, item, entry, turnOn) {
  const via = entry?.toggleVia;
  if (via?.kind === "rollOption") {
    if (typeof actor?.toggleRollOption !== "function") throw new Error("actor has no toggleRollOption");
    await actor.toggleRollOption(via.domain, via.option, item.id, turnOn);
    return;
  }
  for (const step of entry?.steps ?? []) {
    if (step.op !== "applyCondition" || step.duration !== "untilToggledOff") continue;
    if (turnOn) {
      if (step.value != null) await actor.increaseCondition(step.slug, { value: step.value });
      else await actor.increaseCondition(step.slug);
    } else {
      await actor.decreaseCondition(step.slug, { forceRemove: true });
    }
  }
}

/** Whether the roll option behind a native toggle is currently on. */
export function rollOptionIsOn(actor, toggleVia) {
  if (toggleVia?.kind !== "rollOption") return false;
  return actor?.rollOptions?.[toggleVia.domain]?.[toggleVia.option] === true;
}
