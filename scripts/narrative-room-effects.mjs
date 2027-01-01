// #615: the closed vocabulary of mechanical effects a narrative room's customization may name, and the validator for it. A leaf: it imports nothing, so
// `dungeon-runner.mjs` and `ui/dungeon-app.mjs` can both use it and the agent-service schema can pin a copy of the keys (its image holds only tools/agent-service).
// Every key is one `applyRoomEffect` (ui/dungeon-app.mjs) already applies: no new game rule. The agent result is untrusted, so anything that is not exactly
// right is dropped and the room keeps the Journey Spread's effect.

export const NARRATIVE_REWARD_EFFECTS = ["treasure", "friendly_aid", "ready_foraging"];
export const NARRATIVE_COST_EFFECTS = ["exhaustion"];
export const NARRATIVE_EFFECT_KEYS = [...NARRATIVE_REWARD_EFFECTS, ...NARRATIVE_COST_EFFECTS];

export const isNarrativeEffectKey = (key) => typeof key === "string" && NARRATIVE_EFFECT_KEYS.includes(key);

const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);

/** One reward key and one cost key, in either order. */
function isRewardCostPair(a, b) {
  return (NARRATIVE_REWARD_EFFECTS.includes(a) && NARRATIVE_COST_EFFECTS.includes(b)) || (NARRATIVE_COST_EFFECTS.includes(a) && NARRATIVE_REWARD_EFFECTS.includes(b));
}

/**
 * `{ effect, options }` a narrative room of `archetype` may keep from an untrusted `{ effect, options }`:
 * - `ally`: `effect` only when it is `"friendly_aid"`.
 * - `choice`: each option's `effect` only when there are exactly two options and one is a reward key and the other a cost key; otherwise every option's effect is removed
 *   (label and consequence are untouched, so the room still works).
 * - anything else: no effect at all.
 * `options` is null unless the input was an array. Pure; never throws; the input is not mutated.
 */
export function validateNarrativeEffects(archetype, input) {
  const { effect, options } = isObject(input) ? input : {};
  const stripped = Array.isArray(options) ? options.map((o) => { if (!isObject(o)) return o; const { effect: _drop, ...rest } = o; return rest; }) : null;
  let kept = stripped;
  if (archetype === "choice" && stripped && stripped.length === 2 && options.every(isObject) && isRewardCostPair(options[0].effect, options[1].effect)) {
    kept = stripped.map((o, i) => ({ ...o, effect: options[i].effect }));
  }
  return { effect: archetype === "ally" && effect === "friendly_aid" ? "friendly_aid" : null, options: kept };
}
