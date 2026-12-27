/**
 * #3163: what the optional `strike` step fields of a `sequence` feat do (Triggerbrand Salvo, Stab and Blast, Break Them Down,
 * Two-Weapon Fusillade, Finish the Job). A leaf: `dungeon-combat.mjs` (#2388) only calls `sequenceStrikeFields` from the
 * sequence's strike executor and hands the result to `executeTargetedStrikeFeat`.
 *
 * Fields (validated at load in feat-action-sequences.mjs):
 *  - `weaponRequirement.combination`: a held combination weapon (a weapon with the `combination` trait; its melee mode is
 *    the strike action's alternate usage, a clone with `flags.pf2e.comboMeleeUsage` that keeps the weapon's id), the same
 *    weapon for every combination step of one sequence; `.ranged` a ranged mode; `.oneHanded` an unarmed or one-handed Strike.
 *  - `hand` "main" | "off": the two held one-handed weapons in the actor's own Strike order (pf2e records no hand for a
 *    weapon, so the first is "main"); each step picks its weapon's Strike.
 *  - `onlyIfPreviousHit`: the step is skipped (not an abort of the Strike already made) unless the previous Strike hit.
 *  - `attackBonus`: a circumstance bonus to this attack roll, only when the previous Strike of the sequence hit.
 *  - `mapDeferred`: the Strikes of the group (consecutive steps carrying it) use the multiple attack penalty the group
 *    started at; the attacks all count afterwards.
 *  - `mapFromLast`: the Strike uses the multiple attack penalty of the previous Strike (one step less than now).
 *  - `bothHitNote`: a GM note when every Strike of the sequence hit (an effect the module does not apply).
 * A step with none of these returns the neutral result and runs exactly as before. Never throws.
 */
import { strikeUsable, isMeleeStrikeAction, REACH_EPSILON, circumstanceModifier, sequenceStrikeDescriptor } from "./combat-primitives.mjs";
import { actionReachSquares, targetedStrikeActionAllowed } from "./combat-leaves.mjs";
import { isLoadable, ammoLoaded } from "./firearm-state.mjs";

const FIELD_KEYS = ["hand", "onlyIfPreviousHit", "attackBonus", "mapDeferred", "mapFromLast", "bothHitNote"];
const REQUIREMENT_KEYS = ["ranged", "combination", "oneHanded"];
const HIT = new Set(["success", "criticalSuccess"]);

/** Whether a strike step uses any #3163 field. */
export const stepUsesStrikeFields = (step) => FIELD_KEYS.some((k) => step?.[k] !== undefined) || REQUIREMENT_KEYS.some((k) => step?.weaponRequirement?.[k] !== undefined);

const traitsOf = (item) => new Set([...Array.from(item?.traits ?? []), ...(Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : [])].map(String));
const isHeld = (item) => item?.system?.equipped?.carryType === "held";
const handsHeldOf = (item) => Number(item?.system?.equipped?.handsHeld ?? 0);
const sameWeapon = (a, b) => !!a && !!b && ((!!a.id && a.id === b.id) || (!!a.slug && a.slug === b.slug));
const strikeSlug = (a) => a?.item?.slug ?? a?.slug ?? a?.label;
const allStrikes = (actor) => (actor?.system?.actions ?? []).flatMap((a) => [a, ...(Array.isArray(a?.altUsages) ? a.altUsages : [])]);
const isCombinationStrike = (a) => isHeld(a?.item) && (traitsOf(a.item).has("combination") || a.item?.flags?.pf2e?.comboMeleeUsage === true);

/** The two held one-handed weapon Strikes (top-level actions, the actor's own order), `[main, off]`, or null. */
export function heldWeaponPair(actor) {
  const seen = new Set();
  const out = [];
  for (const a of actor?.system?.actions ?? []) {
    if (a?.type !== "strike" || a.item?.type !== "weapon" || !isHeld(a.item) || handsHeldOf(a.item) !== 1) continue;
    const key = a.item.id ?? a.item.slug;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out.length >= 2 ? out.slice(0, 2) : null;
}

/** Two-Weapon Fusillade's requirement: two weapons in different hands, both Strikes usable, one a loaded firearm or crossbow. */
export function twoWeaponsOneLoaded(actor) {
  try {
    const pair = heldWeaponPair(actor);
    if (!pair || !pair.every(strikeUsable)) return false;
    return pair.some((a) => ["firearm", "crossbow"].includes(a.item.system?.group) && isLoadable(a.item) && ammoLoaded(a.item));
  } catch {
    return false;
  }
}

/** Whether the actor holds a combination weapon (any mode). */
export function holdsCombinationWeapon(actor) {
  try {
    return allStrikes(actor).some(isCombinationStrike);
  } catch {
    return false;
  }
}

/**
 * Finish the Job's weapon requirement: the failed Strike (`limb`, the Strike action's slug) was made with a one-handed firearm
 * or crossbow, and the other hand holds a melee weapon or nothing.
 */
export function failedStrikeSetsUpFinish(actor, limb) {
  try {
    const strike = (actor?.system?.actions ?? []).find((a) => a?.type === "strike" && strikeSlug(a) === limb);
    const weapon = strike?.item;
    if (!weapon || !["firearm", "crossbow"].includes(weapon.system?.group) || !isHeld(weapon) || handsHeldOf(weapon) !== 1) return false;
    const others = Array.from(actor.items ?? []).filter((i) => i !== weapon && i.id !== weapon.id && isHeld(i));
    return others.every((i) => i.type === "weapon" && !i.isRanged && i.system?.range == null);
  } catch {
    return false;
  }
}

const NEUTRAL = Object.freeze({ skip: null, abort: null, action: null, extras: null, mapAdjust: 0, gmNote: null, settle: () => {} });

/**
 * The Strike action a `strike` step makes, or null. `distanceSquares` null skips the reach test (the offer-time check).
 */
export function pickStrikeAction(step, { actor, state = {}, distanceSquares = null, gridDistanceFt = 5, lastAction = null } = {}) {
  try {
    const wr = step.weaponRequirement ?? {};
    const descriptor = sequenceStrikeDescriptor(step);
    let pool = allStrikes(actor).filter((a) => strikeUsable(a) && targetedStrikeActionAllowed(a, descriptor));
    if (wr.ranged === true) pool = pool.filter((a) => !isMeleeStrikeAction(a));
    if (wr.combination === true) pool = pool.filter((a) => isCombinationStrike(a) && (!state.comboItem || sameWeapon(a.item, state.comboItem)));
    if (wr.oneHanded === true) pool = pool.filter((a) => a.item?.system?.category === "unarmed" || (isHeld(a.item) && handsHeldOf(a.item) === 1));
    if (step.hand) {
      const weapon = heldWeaponPair(actor)?.[step.hand === "main" ? 0 : 1]?.item;
      pool = pool.filter((a) => sameWeapon(a.item, weapon));
    }
    if (step.mapFromLast === true) pool = pool.filter((a) => strikeSlug(a) !== lastAction?.strike?.limb);
    if (distanceSquares !== null) pool = pool.filter((a) => distanceSquares <= actionReachSquares(a, gridDistanceFt) + REACH_EPSILON);
    pool.sort((a, b) => (b.totalModifier ?? 0) - (a.totalModifier ?? 0));
    return pool[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * What a `strike` step with #3163 fields does, given `ctx`: `{ actor, state, steps, index, turn: { mapIncrement, lastAction },
 * distanceSquares, gridDistanceFt }`. Returns `{ skip, abort, action, extras, mapAdjust, gmNote, settle(result) }`:
 * `skip` (a text) ends the step silently, `abort` (a text) aborts the sequence, `action` is the Strike to make,
 * `extras` go to the attack roll, `mapAdjust` adds to the step's MAP increase, `gmNote` is appended to the step's result and
 * `settle(result)` records the Strike in `state` once it was made.
 */
export function sequenceStrikeFields(step, ctx = {}) {
  try {
    if (!stepUsesStrikeFields(step)) return NEUTRAL;
    const { actor, state = {}, steps = [], index = 0, turn = {} } = ctx;
    const lastAction = turn.lastAction ?? null;
    if (step.onlyIfPreviousHit && !HIT.has(state.lastStrikeOutcome)) return { ...NEUTRAL, skip: "skipped: the previous Strike did not hit" };
    const action = pickStrikeAction(step, { actor, state, distanceSquares: ctx.distanceSquares ?? null, gridDistanceFt: ctx.gridDistanceFt ?? 5, lastAction });
    if (!action) return { ...NEUTRAL, abort: "no Strike possible with the weapon this step needs (is it loaded and in reach?)" };

    // The group of consecutive `mapDeferred` steps holds the MAP it started at; `mapGroupOpen` says a later step is in the group.
    let mapAdjust = 0;
    if (step.mapDeferred === true) {
      if (state.mapGroupOpen !== true) state.mapGroupBase = state.attacksMade ?? 0;
      state.mapGroupOpen = steps.slice(index + 1).some((s) => s?.mapDeferred === true);
      mapAdjust = state.mapGroupBase - (state.attacksMade ?? 0);
    } else if (step.mapFromLast === true) {
      mapAdjust = (turn.mapIncrement ?? 0) + (state.attacksMade ?? 0) >= 1 ? -1 : 0;
    }

    const extras = { strikeAction: action };
    let gmNote = null;
    if (step.attackBonus && HIT.has(state.lastStrikeOutcome)) {
      const bonus = circumstanceModifier(`sequence-strike-${step.attackBonus}`, "Strike sequence", step.attackBonus);
      if (bonus) extras.modifiers = [bonus];
      else gmNote = `the +${step.attackBonus} circumstance bonus to this Strike could not be applied -- adjust the result by hand`;
    }
    return {
      skip: null,
      abort: null,
      action,
      extras,
      mapAdjust,
      gmNote,
      settle(result) {
        const outcome = result?.strikeOutcomes?.[0] ?? null;
        state.lastStrikeOutcome = outcome;
        (state.strikeOutcomes ??= []).push(outcome);
        if (step.weaponRequirement?.combination === true && !state.comboItem) state.comboItem = action.item;
        if (step.bothHitNote && state.strikeOutcomes.every((o) => HIT.has(o))) {
          result.gmNote = [result.gmNote, `${step.bothHitNote}`].filter(Boolean).join("\n");
        }
        if (gmNote) result.gmNote = [result.gmNote, gmNote].filter(Boolean).join("\n");
      },
    };
  } catch (err) {
    return { ...NEUTRAL, abort: `the Strike fields could not be read (${err?.message ?? err})` };
  }
}
