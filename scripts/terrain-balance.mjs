/**
 * #973 (Task 5a, from #984): Balance on uneven ground. PF2e's Balance action
 * (actions/skill/balance.json): the creature is Off-Guard for as long as it is
 * on narrow surfaces or uneven ground; critical success moves up to Speed,
 * success moves up to Speed with the ground as difficult terrain (already
 * priced by buildCellCost), failure leaves it stationary (the move ends before
 * the square), critical failure makes it fall Prone (the move ends).
 *
 * `walkStepsBalanced` walks a step list, rolling Balance lazily as each
 * uneven square is about to be entered. Everything Foundry-facing is
 * injected so the logic is testable.
 */

/** The uneven zone (with a Balance DC) on `terrain` that applies to a
 * walking mover, or null. A zone scoped to other modes, or excluding this
 * mover as its own source, does not apply. */
export function unevenZoneFor(terrain, { mode = "land", tokenId = null } = {}) {
  for (const zone of terrain?.zones ?? []) {
    if (zone.kind !== "uneven") continue;
    if (zone.excludeSourceTokenId && zone.excludeSourceTokenId === tokenId) continue;
    if (zone.appliesToModes && !zone.appliesToModes.includes(mode)) continue;
    return zone;
  }
  return null;
}

/** What a Balance outcome means for the move (the table above). */
export function balanceConsequence(outcome) {
  switch (outcome) {
    case "criticalSuccess":
    case "success":
      return { proceed: true, prone: false };
    case "criticalFailure":
      return { proceed: false, prone: true };
    default:
      return { proceed: false, prone: false };
  }
}

/**
 * `steps` are `{gx, gy}` cells. `deps`:
 *  - `unevenAt(cell)`: the uneven zone at that square, or null (a mover
 *    that is flying, or a scene with no terrain, reports null everywhere);
 *  - `walk(steps)`: moves the token through those cells;
 *  - `rollBalance(dc)`: resolves to an outcome string;
 *  - `hasOffGuard()`, `addOffGuard()`, `removeOffGuard()`, `fallProne()`,
 *    `note(text)`: condition and chat plumbing.
 * `startCell`'s own unevenness is passed as `startUneven`. Returns
 * `{ stopped }`: true when a failed Balance ended the move early.
 */
export async function walkStepsBalanced(steps, deps, { startUneven = false } = {}) {
  let appliedOffGuard = false;
  let segmentStart = 0;
  let onUneven = startUneven;
  let stopped = false;
  for (let i = 0; i < steps.length && !stopped; i += 1) {
    const zone = deps.unevenAt(steps[i]);
    if (!zone) {
      onUneven = false;
      continue;
    }
    if (i > segmentStart) await deps.walk(steps.slice(segmentStart, i));
    segmentStart = i;
    // Off-Guard from the moment the creature is on uneven ground, whatever the roll says.
    if (!onUneven && !deps.hasOffGuard()) {
      await deps.addOffGuard();
      appliedOffGuard = true;
    }
    if (zone.balanceDC != null) {
      const outcome = await deps.rollBalance(zone.balanceDC);
      const result = balanceConsequence(outcome);
      if (!result.proceed) {
        if (result.prone) await deps.fallProne();
        await deps.note(result.prone ? "fell Prone balancing on uneven ground; its movement ends" : "could not balance on uneven ground and stays put; its movement ends");
        stopped = true;
        // It never stepped onto the uneven square: Off-Guard goes if it is not already on uneven ground.
        if (!onUneven && appliedOffGuard) {
          await deps.removeOffGuard();
          appliedOffGuard = false;
        }
        break;
      }
    }
    onUneven = true;
    await deps.walk([steps[i]]);
    segmentStart = i + 1;
  }
  if (!stopped && segmentStart < steps.length) await deps.walk(steps.slice(segmentStart));
  // Leaving every uneven square ends the Off-Guard this move applied.
  if (!stopped && appliedOffGuard && !deps.unevenAt(steps.at(-1))) await deps.removeOffGuard();
  return { stopped };
}
