/**
 * #2490: the Sustain deps for a self-flagged record: whether its effect still stands and how to extend it. The extender is chosen by
 * the record's ability slug (Clear as Air today: extendClearAsAir, #2167). Separate from impulse-sustain.mjs so the executor that
 * writes the record (clear-as-air-feat.mjs) can import that file without a cycle. Never imports dungeon-combat.mjs.
 */
import { ownEffectPresent } from "./impulse-sustain.mjs";
import { extendClearAsAir } from "./clear-as-air-feat.mjs";

const EXTENDERS = { "clear-as-air": (actor, ctx) => extendClearAsAir(actor, ctx) };

/** `{ hasOwnEffect, extendSelfEffect }` for `sustainDepsFor`. extendSelfEffect resolves false for an unknown impulse. */
export function selfSustainDeps(actor, combat) {
  return {
    hasOwnEffect: (entry) => ownEffectPresent(actor, entry),
    extendSelfEffect: async (a, entry) => {
      const extend = EXTENDERS[entry?.abilitySlug];
      return extend ? (await extend(a, { combat })) === true : false;
    },
  };
}
