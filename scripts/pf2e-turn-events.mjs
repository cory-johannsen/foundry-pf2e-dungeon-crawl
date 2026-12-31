/**
 * #4370: pf2e 8.7.2 handles a turn change DETACHED from `nextTurn`, in its own event methods (src/module/encounter/document.ts `_onStartTurn` / `_onEndTurn`):
 * `combatant.onStartTurn()` (combatant.ts) first issues an un-awaited `this.update(roundOfLastTurn)`, then `await actor.update(...)` on the NEW current combatant's actor (unconditional, even
 * empty) and the round recharge, and fires `Hooks.callAll("pf2e.startTurn", combatant, encounter, userId)` last; `combatant.onEndTurn()` runs the previous combatant's turn-end effects, awaits
 * `this.update(roundOfLastTurnEnd)` and fires `pf2e.endTurn`. A delayed blast detonates INSIDE that turn change; if its kill ends the combat and deletes the tokens before pf2e's queued writes run,
 * Foundry fails them resolving the deleted token ("undefined id [..] does not exist in the EmbeddedCollection collection"). The end therefore waits for pf2e's own two events.
 *
 * pf2e SKIPS the start when `combatant.roundOfLastTurn === round`, and the end when the turn was skipped or `roundOfLastTurnEnd === round` (of the turn that ended), so the watcher expects only
 * what pf2e will fire. It must be created at the START of the updateCombat handler (before the first await), because the hooks fire a few awaits later; at that moment the flag writes pf2e
 * issues have not been applied locally yet (a document update lands after the backend round trip), so the flags read there are the ones pf2e's own skip tests read (UNVERIFIED LIVE).
 *
 * `PF2E_TURN_EVENTS_FAILSAFE_MS` is the ONE failsafe: if an expected pf2e hook never fires (pf2e threw, or my skip tests disagree with pf2e's), the end proceeds after it and logs once. It is not
 * a delay the happy path waits. Foundry-free leaf; reads `Hooks` through `deps.hooks`, nothing at load.
 */
export const PF2E_TURN_EVENTS_FAILSAFE_MS = 5000;

const NONE = { settled: async () => {}, dispose: () => {} };

/**
 * `watchPf2eTurnEvents(combat, { hooks = globalThis.Hooks })` -> `{ settled(): Promise<void>, dispose() }`. Never throws; with nothing to wait for, `settled()` resolves at once with no timer.
 * `combat.combatant` is the new current combatant, `combat.previous` `{ round, combatantId }` the turn that ended.
 */
export function watchPf2eTurnEvents(combat, { hooks = globalThis.Hooks } = {}) {
  try {
    const round = combat?.round;
    const readFlag = (c, key) => c?.flags?.pf2e?.[key] ?? c?.[key] ?? null;
    const expected = []; // { event, combatantId }
    const current = combat?.combatant;
    if (current?.id && !(typeof round === "number" && readFlag(current, "roundOfLastTurn") === round)) {
      expected.push({ event: "pf2e.startTurn", combatantId: current.id });
    }
    const prevId = combat?.previous?.combatantId;
    const prevRound = combat?.previous?.round;
    const prev = prevId ? combat?.combatants?.get?.(prevId) : null;
    const skipped = !!prev?.isDefeated && combat?.settings?.skipDefeated === true; // Foundry skips a defeated combatant's turn on a skipDefeated combat
    if (prev?.id && combat?.started !== false && !skipped && !(typeof prevRound === "number" && readFlag(prev, "roundOfLastTurnEnd") === prevRound)) {
      expected.push({ event: "pf2e.endTurn", combatantId: prev.id });
    }
    if (!expected.length || typeof hooks?.on !== "function") return NONE;
    const fired = new Set();
    const waiters = [];
    const ids = [];
    for (const { event, combatantId } of expected) {
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      waiters.push(promise);
      const id = hooks.on(event, (combatant) => {
        if (combatant?.id === combatantId) { fired.add(event); resolve(); }
      });
      ids.push([event, id]);
    }
    let timer = null;
    const dispose = () => {
      clearTimeout(timer);
      timer = null;
      for (const [event, id] of ids.splice(0)) { try { hooks.off?.(event, id); } catch { /* a removed listener is best effort */ } }
    };
    return {
      async settled() {
        let tripped = false;
        const failsafe = new Promise((resolve) => {
          timer = setTimeout(() => { tripped = true; resolve(); }, PF2E_TURN_EVENTS_FAILSAFE_MS);
        });
        await Promise.race([Promise.all(waiters), failsafe]);
        if (tripped) {
          const missing = expected.filter((e) => !fired.has(e.event)).map((e) => e.event).join(", ");
          console.warn(`pf2e-dungeon-crawl | #4370: pf2e's turn events (${missing}) did not fire within ${PF2E_TURN_EVENTS_FAILSAFE_MS} ms; ending the combat anyway`);
        }
        dispose();
      },
      dispose,
    };
  } catch {
    return NONE;
  }
}
