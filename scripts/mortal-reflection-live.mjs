/**
 * #2372: the live steps of Mortal Reflection (mortal-reflection.mjs is pure): the system's own `Effect: Mortal Reflection` on the automaton
 * (an existing one of this ability is deleted first, so a repeat refreshes and never stacks), the copy of the victim's effect (an earlier
 * copy of the same source effect is replaced), the origin-item traits (`fromUuidSync(effect.system.context.origin.item).traits`, a Set) and
 * the copyable-effect count the offer orders by. Imports no combat module: `effectSource` (`agentSelfEffectSource`) is injected.
 */
import { copyableEffects, COPY_FLAG, SPEED_FLAG } from "./mortal-reflection.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The traits of the item that applied `effect` (its origin), a Set; null when there is no origin or it does not resolve. */
export function originTraitsOf(effect) {
  const uuid = effect?.system?.context?.origin?.item;
  if (typeof uuid !== "string" || !uuid) return null;
  try {
    const origin = globalThis.fromUuidSync?.(uuid);
    const traits = origin?.traits;
    return traits instanceof Set ? traits : Array.isArray(traits) ? new Set(traits) : null;
  } catch {
    return null;
  }
}

/** How many effects of `actor` Mortal Reflection could copy (0 when unreadable): the offer lists a target with some first. */
export function reflectionCopyableCount(actor, entry) {
  try {
    return copyableEffects(actor, { maxRank: entry.copy.maxRank, traits: entry.copy.traits, originTraits: originTraitsOf }).copyable.length;
  } catch {
    return 0;
  }
}

/** An effect of `actor` carrying the module flag `flag`, optionally narrowed by `match(flagValue)`. */
const flagged = (actor, flag, match = () => true) => Array.from(actor?.itemTypes?.effect ?? []).filter((e) => e?.flags?.[MODULE_ID]?.[flag] && match(e.flags[MODULE_ID][flag]));

/** The injected live deps of `applyMortalReflection`. `effectSource` is `agentSelfEffectSource`. */
export function mortalReflectionDeps({ combatant, item, effectSource }) {
  const actor = combatant.actor;
  return {
    createSpeedEffect: async (entry) => {
      const effect = await globalThis.fromUuid(entry.effectUuid);
      if (typeof effect?.toObject !== "function") return false;
      const source = effectSource(combatant, item, effect, combatant);
      source.flags = { ...(source.flags ?? {}), [MODULE_ID]: { ...(source.flags?.[MODULE_ID] ?? {}), [SPEED_FLAG]: true } };
      const old = flagged(actor, SPEED_FLAG).map((e) => e.id);
      if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
      await actor.createEmbeddedDocuments("Item", [source]);
      return true;
    },
    createCopy: async (source, existing) => {
      if (existing?.id) await actor.deleteEmbeddedDocuments("Item", [existing.id]);
      await actor.createEmbeddedDocuments("Item", [source]);
      return true;
    },
    existingCopy: (holder, effect) => flagged(holder, COPY_FLAG, (c) => c.sourceEffectId === effect.id && c.sourceActorUuid === effect.parent?.uuid)[0] ?? null,
    originTraits: originTraitsOf,
    worldTime: () => globalThis.game?.time?.worldTime ?? 0,
  };
}
