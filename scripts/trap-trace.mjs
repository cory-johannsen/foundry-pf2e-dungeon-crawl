/**
 * #3581: a diagnostic trace of the walk-over trap path (trap-combat.mjs handleTrapTokenMove). Every early exit of
 * that handler is a silent `continue`, so a trap that does not fire looks the same whatever stopped it. `traceTrap`
 * writes ONE console.info line per (stop, hazard id) -- never chat, never a GM whisper -- naming the stop and the
 * live value that caused it. A leaf: no imports, so it cannot add an edge to the module graph.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
const seen = new Set();

/** Test seam: forget what was already reported. */
export function resetTrapTrace() {
  seen.clear();
}

/** Report a stop once per (code, hazard). `hazard` is `{ id, name }`; `detail` is the live value that stopped it. */
export function traceTrap(code, hazard, detail) {
  const key = `${code}|${hazard?.id ?? ""}`;
  if (seen.has(key)) return;
  seen.add(key);
  console.info(`${MODULE_ID} | #3581 trap-trace ${code}: ${hazard?.name ?? "?"}: ${detail}`);
}
