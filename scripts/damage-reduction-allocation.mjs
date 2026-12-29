/**
 * #4159: splits ONE fixed damage reduction (Defend Our Union: the lord's level, twice on a critical success)
 * over a hit's per-type amounts, so it can be written as typed temporary resistances that pf2e applies per
 * instance. Largest per-type amount first (ties in the order given), each share capped at its amount, so the
 * total taken off is min(total, sum of amounts). Pure leaf: imports nothing.
 */
export function allocateReduction(total, amounts) {
  const out = {};
  let remaining = Number(total);
  if (typeof total === "boolean" || !Number.isFinite(remaining) || remaining <= 0) return out;
  const entries = Object.entries(amounts ?? {})
    .map(([type, v]) => [type, Number(v)])
    .filter(([, v]) => Number.isFinite(v) && v > 0);
  entries.sort((a, b) => b[1] - a[1]); // stable: ties keep insertion order
  for (const [type, amount] of entries) {
    if (remaining <= 0) break;
    const share = Math.min(remaining, amount);
    out[type] = share;
    remaining -= share;
  }
  return out;
}
