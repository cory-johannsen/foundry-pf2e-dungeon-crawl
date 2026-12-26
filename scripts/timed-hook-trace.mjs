// #3696: the timed self-state hook's early exits, named on the console (once each), and the "actor is gone" check the hook uses. Leaf: imports nothing.
// The live check on a real Moon Hag showed a deleted timed effect leaving the token where it was with no console output at all: the hook had returned early
// at a silent exit. Live shape (#3688's probe): an UNLINKED token's synthetic actor has the BASE actor's id, so its id is not a key of its collection
// (keyed by token id); a living token actor must not read as deleted.
const seen = new Set();

/** Names an early exit once per `reason` and `key` (an actor or effect id), at console.info level. Never throws. */
export function traceTimedHook(reason, key = "") {
  try {
    const k = `${reason}|${key}`;
    if (seen.has(k)) return;
    seen.add(k);
    console.info(`pf2e-dungeon-crawl | #3696 timed-state trace: ${reason} (${key})`);
  } catch {
    // tracing must never break the hook
  }
}

/** Test seam: forget what was already said. */
export function resetTimedHookTrace() {
  seen.clear();
}

/** Whether the actor an effect was deleted from is itself going or gone (a dungeon cleanup deletes the whole actor, or the token of a synthetic one). */
export function actorGoneAfterDelete(parent) {
  if (!parent) return false;
  if (parent._deleting === true || parent._deleted === true) return true;
  if (parent.isToken === true || parent.token) {
    const token = parent.token;
    const tokens = token?.parent?.tokens;
    return typeof tokens?.has === "function" && token?.id ? !tokens.has(token.id) : false;
  }
  return Boolean(parent.collection && parent.id && !parent.collection.has(parent.id));
}
