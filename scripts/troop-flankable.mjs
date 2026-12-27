/**
 * #2938: a troop segment can be flanked.
 *
 * pf2e 8.7.2 sets `system.attributes.flanking.flankable = !system.traits.value.includes("troop")` inside
 * `NPCPF2e.prepareBaseData` (pf2e.mjs:37850). That one flag switches off `Token#canFlank` (so `isFlanking`, the
 * attack-roll flanking check and the Flanked badge) and `isOffGuardFromFlanking`. Troop Defenses (NPC Core) says
 * "You can measure flanking, cover, and the like using the center of any segment." and nothing forbids flanking a troop.
 *
 * The flag is BASE data: rule elements (`ActiveEffectLike`, phase `applyAEs`, run from `prepareEmbeddedDocuments`)
 * apply after it. So this wrapper only has to set it true after the system's own `prepareBaseData`; the module's Shed
 * Armor (npc-timed-self-state.mjs) and All-Around Vision rule elements still override it to false afterwards.
 * Nothing is stored. Each segment is an unlinked token with its own actor, so it runs per segment.
 *
 * A leaf: imports nothing (no combat core, #2388), reads no `game`/socket at load.
 */

/** The NPC actor class, from pf2e's map (`CONFIG.Actor.documentClass` is a Proxy, not the NPC class). */
function npcClassFromConfig() {
  return globalThis.CONFIG?.PF2E?.Actor?.documentClasses?.npc ?? null;
}

function hasTroopTrait(actor) {
  const traits = actor?.system?.traits?.value;
  if (Array.isArray(traits)) return traits.includes("troop");
  if (traits && typeof traits.has === "function") return traits.has("troop");
  return false;
}

/** World actors plus the actors of troop-flagged scene tokens (unlinked synthetic ones included), deduplicated. Reads `game` when called (at ready), never at load. */
function defaultRefreshTargets() {
  const seen = new Set();
  const game = globalThis.game;
  for (const a of game?.actors ?? []) seen.add(a);
  for (const scene of game?.scenes ?? []) {
    for (const token of scene?.tokens ?? []) {
      if (token?.flags?.pf2e?.troop && token.actor) seen.add(token.actor);
    }
  }
  return seen;
}

/**
 * Actors prepared BEFORE the wrapper existed (world actors, scene-token actors) keep the system's false until something
 * re-prepares them. For each NPC with the `troop` trait whose flag is not true, re-run the system's own preparation
 * (`actor.reset()`, the call pf2e itself makes on troop segments, pf2e.mjs:3793; `prepareData` when there is no reset),
 * which re-runs `prepareBaseData` (now wrapped) and then the rule elements, so Shed Armor still ends false. Each actor
 * is guarded on its own; nothing throws.
 */
function refreshPreparedTroops(getTargets) {
  let targets;
  try {
    targets = Array.from(getTargets() ?? []);
  } catch {
    return;
  }
  for (const actor of targets) {
    try {
      const isNpc = typeof actor?.isOfType === "function" ? actor.isOfType("npc") : actor?.type === "npc";
      if (!isNpc || !hasTroopTrait(actor) || actor.system?.attributes?.flanking?.flankable === true) continue;
      if (typeof actor.reset === "function") actor.reset();
      else if (typeof actor.prepareData === "function") actor.prepareData();
    } catch {
      // one actor failing never stops the others
    }
  }
}

/**
 * Wraps `npcClass.prototype.prepareBaseData` exactly once (marker `__pf2edcWrapped`). The original always runs first and
 * its errors propagate untouched; the wrapper's own step never throws. The first install also re-prepares troops that were prepared before it (see `refreshPreparedTroops`). Returns whether the wrapper is in place.
 */
export function installTroopFlankable({ npcClass = npcClassFromConfig(), refreshTargets = defaultRefreshTargets } = {}) {
  try {
    const proto = npcClass?.prototype;
    if (typeof proto?.prepareBaseData !== "function") return false;
    if (proto.prepareBaseData.__pf2edcWrapped) return true;
    const original = proto.prepareBaseData;
    const wrapped = function prepareBaseData(...args) {
      const result = original.apply(this, args);
      try {
        const flanking = this?.system?.attributes?.flanking;
        if (flanking && typeof flanking === "object" && hasTroopTrait(this)) flanking.flankable = true;
      } catch {
        // leave the system's value
      }
      return result;
    };
    Object.defineProperty(wrapped, "__pf2edcWrapped", { value: true });
    proto.prepareBaseData = wrapped;
    refreshPreparedTroops(refreshTargets); // first install only: a second install returned above
    return true;
  } catch {
    return false;
  }
}
