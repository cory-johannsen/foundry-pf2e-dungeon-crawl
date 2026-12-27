/**
 * #2728: the seam registry that cuts the recursive group of scripts/dungeon-combat.mjs. A LEAF: it imports nothing from the combat core.
 *
 * The core's 69-, 8- and 3-symbol strongly connected components (the symbol-graph report of #2388) are broken by eight seams: an
 * in-group symbol calls one of these functions as `seam.<name>(...)` instead of by name. The core registers each real function once,
 * at the top of its module body (`registerSeam("<name>", <name>)`), before any load-time statement can call one. Extracted modules
 * then reach the group's functions through `seam.*` and never import the core.
 *
 * `seam.<name>` is a stable wrapper: reading the property never throws (it may be read at load, or taken by value into a deps object),
 * calling it before registration throws a named error, and afterwards it forwards arguments, `this` and the return value (a promise
 * from an async function is returned untouched).
 */
export const SEAM_NAMES = Object.freeze([
  "applyDefeatIfReducedToZero",
  "strideByPosture",
  "executeAllyProtectionBody",
  "executeAttackTriggeredReaction",
  "interceptSpellCasting",
  "armAgentTimeout",
  "computeNpcSelfEntries",
  "executeNpcSelfCandidate",
]);

const registered = new Map();

/** Register the real function behind a declared seam. An unknown name, a non-function, or a second registration throws. */
export function registerSeam(name, fn) {
  if (!SEAM_NAMES.includes(name)) throw new Error(`combat seam ${name} is not a declared seam`);
  if (typeof fn !== "function") throw new TypeError(`combat seam ${name} must be registered with a function`);
  if (registered.has(name)) throw new Error(`combat seam ${name} was already registered`);
  registered.set(name, fn);
}

function wrapperFor(name) {
  return {
    [name](...args) {
      const fn = registered.get(name);
      if (!fn) throw new Error(`combat seam ${name} called before it was registered`);
      return fn.apply(this, args);
    },
  }[name];
}

export const seam = Object.freeze(Object.fromEntries(SEAM_NAMES.map((name) => [name, wrapperFor(name)])));
