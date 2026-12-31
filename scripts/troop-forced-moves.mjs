// #4431: the troop SEGMENT tokens a forced move (Hurricane Blast's push) is moving right now. An import-free leaf. The troop cohesion step (troop-movement.mjs `followTroop`) drags every
// other segment along when one segment moves; a segment that is itself being force-moved by the same effect must not be dragged as well, or it moves twice (8 squares for a 20 ft push).
const forced = new Map();

/** Marks the segment token ids as being force-moved (counted, so overlapping effects release independently). */
export function markForced(ids) {
  for (const id of ids ?? []) if (id != null) forced.set(id, (forced.get(id) ?? 0) + 1);
}

/** Releases one mark on each id. */
export function clearForced(ids) {
  for (const id of ids ?? []) {
    const n = (forced.get(id) ?? 0) - 1;
    if (n > 0) forced.set(id, n);
    else forced.delete(id);
  }
}

export const isForced = (id) => forced.has(id);
