/**
 * #3735: a diagnostic trace of why a leader command that has the troop use its own ability (Dance, Puppets, Dance!) is not offered. Every
 * no-offer exit of that path is a silent `continue` or `return []`, so a command that never shows up looks the same whatever stopped it.
 * `traceOffer` writes ONE console.info line per (gate, leader, troop) until reload -- never chat, never a GM whisper -- naming the leader, the
 * troop as seen (its actor name AND its combatant/token names), the gate and the values compared. A leaf: no imports, so it adds no graph edge.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
const seen = new Set();

/** Test seam: forget what was already reported. */
export function resetOfferTrace() {
  seen.clear();
}

const q = (v) => (v === undefined || v === null ? "?" : `'${v}'`);

/** A combatant as seen: its own name, its actor's and its token's. */
function describe(c) {
  if (!c) return "?";
  return `combatant=${q(c.name)} actor=${q(c.actor?.name)} token=${q(c.token?.name ?? c.token?.document?.name)}`;
}

/** Report a stop once per (gate, leader id, troop id). `leader` and `troop` are combatants (troop may be null); `detail` (a string, or a function returning one) holds the values compared. */
export function traceOffer(gate, leader, troop, detail) {
  const key = `${gate}|${leader?.id ?? ""}|${troop?.id ?? ""}`;
  if (seen.has(key)) return;
  seen.add(key);
  try {
    const text = typeof detail === "function" ? detail() : detail; // a function is only evaluated for a reason not yet reported
    console.info(`${MODULE_ID} | #3735 offer-trace ${gate}: leader ${describe(leader)}${troop ? `; troop ${describe(troop)}` : ""}: ${text}`);
  } catch (err) {
    console.info(`${MODULE_ID} | #3735 offer-trace ${gate}: (trace failed: ${err?.message ?? err})`); // a trace never changes what the offer does
  }
}
