/**
 * #2915: the shaped impulses Channel Elements would unlock. computeTargetedActionVocabularyEntries skips the conditionSelf,
 * spellEffectSelf and conflagration shapes (their own entry builders offer them), so the unlock check for Channel Elements asks each
 * registered probe "would this impulse be usable if the aura were up". A probe returns entries shaped like the targeted ones, each with
 * `requires: [{ type: "auraActive" }]`. Never imports dungeon-combat.mjs.
 */
import { computeClearAsAirEntries } from "./clear-as-air-feat.mjs";
import { computeConflagrationUnlockEntries } from "./conflagration-walk-feat.mjs";

const AURA_REQUIRES = Object.freeze([Object.freeze({ type: "auraActive" })]);
const probes = [];

/** Adds a probe `(actor, turnState) -> Array`. Walk Through the Conflagration (#2168) registers below. */
export function registerShapedUnlock(probe) {
  if (typeof probe === "function") probes.push(probe);
}

/** Every registered probe's entries, concatenated; a throwing probe is skipped with a warning. */
export function shapedUnlocks(actor, turnState) {
  const out = [];
  for (const probe of probes) {
    try {
      out.push(...(probe(actor, turnState) ?? []));
    } catch (err) {
      console.warn("#2915: skipping a shaped-unlock probe:", err?.message ?? err);
    }
  }
  return out;
}

const registerDefaults = () => {
  registerShapedUnlock((actor, turnState) => computeClearAsAirEntries(actor, turnState, { assumeAura: true }).map((e) => ({ ...e, requires: [...AURA_REQUIRES] })));
  registerShapedUnlock((actor, turnState) => computeConflagrationUnlockEntries(actor, turnState)); // #2168
};
registerDefaults();

/** (tests) back to the module's own probes. */
export function resetShapedUnlocks() {
  probes.length = 0;
  registerDefaults();
}
