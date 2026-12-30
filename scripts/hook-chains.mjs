/**
 * #4370: Foundry fires a hook handler without awaiting it, so the chain a damage or defeat starts (the updateActor, createItem and updateCombatant handlers in
 * module.mjs) keeps running after the code that caused it has moved on. A delayed blast that kills the last foe ended the combat and deleted the foe's token
 * while that foe's updateActor chain was still to write its corpse record on the token (live v0.134.754: "undefined id [<token id>] does not exist in the
 * EmbeddedCollection collection", 6 ms after the token deletions). `trackHookChain` registers a handler's run; `settleHookChains` waits for every run in
 * flight, an event (each run's own promise), not a timer. Foundry-free leaf; imports nothing.
 */
const inFlight = new Set();

/** Wraps a hook handler so each run is tracked until it settles; the handler's own result and rejection are unchanged. */
export function trackHookChain(handler) {
  return function trackedHookChain(...args) {
    let run; // the handler starts synchronously, as an untracked one would (its first await is the only deferral)
    try { run = Promise.resolve(handler.apply(this, args)); } catch (err) { run = Promise.reject(err); }
    const entry = run.then(() => {}, () => {});
    inFlight.add(entry);
    entry.then(() => inFlight.delete(entry));
    return run;
  };
}

/** Resolves once every tracked run in flight (including ones that start while it waits) has settled. Never rejects. */
export async function settleHookChains() {
  while (inFlight.size) await Promise.all([...inFlight]);
}
