/**
 * #1120: the closed kinetic requirement-predicate grammar -- pure, no Foundry
 * API surface, no actor reads (kinetic-state.mjs reads the actor and hands the
 * resulting state in). Extends #947's closed requirement set with the
 * predicates a kineticist impulse's gating reduces to:
 *
 *   { type: "auraActive" }                 the kinetic aura is up
 *   { type: "gateDeactivated" }           #1857: the kinetic gate is deactivated (the aura is off)
 *   { type: "elementIs", element }         `element` is one of the actor's kinetic elements
 *   { type: "usesElement", element }       as elementIs, and (when the aura carries a
 *                                          single element) the aura's element matches
 *   { type: "junctionAvailable" }          the impulse takes 2+ actions, its element has an
 *                                          impulse junction for this actor and the junction
 *                                          has not fired this round
 *   { type: "gateDepthAtLeast", n }        the actor has at least n Gate's Threshold features
 *
 * Rules basis (pf2e 8.5.0 class-features/actions, verified in #1120): "you can't
 * use new impulses while your kinetic aura is deactivated" (Channel Elements),
 * so every impulse implicitly requires the aura; the impulse junction "occurs
 * when you use an impulse of the chosen element that takes 2 actions or more",
 * "only one impulse junction per round".
 */

export const KINETIC_ELEMENTS = Object.freeze(["air", "earth", "fire", "metal", "water", "wood"]);
export const KINETIC_PREDICATE_TYPES = Object.freeze(["auraActive", "gateDeactivated", "elementIs", "usesElement", "junctionAvailable", "gateDepthAtLeast"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Whether `requires` is an array of closed kinetic predicates. */
export function validateKineticRequires(requires) {
  if (!Array.isArray(requires)) return false;
  return requires.every((p) => {
    if (!isObj(p) || !KINETIC_PREDICATE_TYPES.includes(p.type)) return false;
    if (p.type === "elementIs" || p.type === "usesElement") return KINETIC_ELEMENTS.includes(p.element);
    if (p.type === "gateDepthAtLeast") return Number.isInteger(p.n) && p.n >= 1 && p.n <= 4;
    return true;
  });
}

/** Closed Requirements phrases that reduce to predicates (the plain text of
 * a Requirements block, trailing period optional). */
const STATE_REQUIREMENT_PHRASES = [
  [/^your kinetic aura is (?:currently )?active\.?$/i, [{ type: "auraActive" }]],
  [/^your kinetic gate is deactivated\.?$/i, [{ type: "gateDeactivated" }]],
];

/** Anything naming the kinetic aura, a junction or the gate -- the #999 text
 * the closed predicates must fully account for. */
export const KINETIC_STATE_TEXT_RE = /kinetic aura|\bjunction\b|\bgate\b/i;

/** The predicates a Requirements block's plain text reduces to, or null when
 * the text is not one of the closed phrases. */
export function parseStateRequirement(plainText) {
  const t = String(plainText ?? "").replace(/\s+/g, " ").trim();
  for (const [re, predicates] of STATE_REQUIREMENT_PHRASES) if (re.test(t)) return predicates.map((p) => ({ ...p }));
  return null;
}

/**
 * Whether every predicate holds. `state` is kinetic-state.mjs's `kineticState`
 * result; `actionCost` and `impulseElement` describe the impulse being offered
 * (needed by junctionAvailable / usesElement). Closed-world: no state, a
 * non-kineticist, an unknown predicate -- false. An empty `requires` holds for
 * everyone (nothing to check). Never throws.
 */
export function kineticRequiresHold(requires, { state, actionCost = null, impulseElement = null } = {}) {
  try {
    if (!Array.isArray(requires) || !requires.length) return Array.isArray(requires);
    if (!state?.isKineticist) return false;
    return requires.every((p) => {
      switch (p?.type) {
        case "auraActive":
          return state.auraActive === true;
        case "gateDeactivated":
          return state.auraActive === false;
        case "elementIs":
          return state.elements.includes(p.element);
        case "usesElement":
          return state.elements.includes(p.element) && (state.auraElement === undefined || state.auraElement === p.element);
        case "junctionAvailable":
          return Number.isInteger(actionCost) && actionCost >= 2 && !!impulseElement && state.junctionElements.includes(impulseElement) && state.junctionUsedThisRound !== true;
        case "gateDepthAtLeast":
          return Number.isInteger(p.n) && state.gateDepth >= p.n;
        default:
          return false;
      }
    });
  } catch {
    return false;
  }
}
