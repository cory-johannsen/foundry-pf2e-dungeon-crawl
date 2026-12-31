/**
 * #2317: the Rocketeer's Rocketing Strafe, second option: "The rocketeer can forgo the melee Strikes to instead make one
 * slide pistol Strike at any point during that movement and Interact to select the next loaded chamber of their slide
 * pistol; they can do these in either order. Any Strike made as part of a Rocketing Strafe deals an additional 2d6 damage
 * and takes the normal multiple attack penalty." The melee option is #1898's (`plan.strideStrikes`, `bonusDamage`,
 * `mapRule`); the parse (npc-move-parse.mjs) leaves this one on the same plan as `strideStrikes.pistolOption`.
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it: what still lives there arrives as `core`
 * (npcMoveDescriptorFor, planNpcMove, actorActionItems, actionItemSlug, isAbilityRecharged, featGatingTraits,
 * moverSpeedsOf, npcMoveBudget, npcMoveStrikeActions, chebyshevSquares). The option is its own candidate (`variant: "pistol"`, slug `<ability>:pistol`) whose plan is
 * the ability's plan with `strideStrikes` replaced by the pistol Strike, so the existing executeStrideStrikes runs it
 * (`maxStrikes` 1, the normal MAP, the bonus damage) with the ranged Strike actions (combat-leaves-2.mjs).
 *
 * The firearm state is firearm-state.mjs's: the module counts loaded rounds against capacity, not chambers, so the
 * chamber Interact changes no count and is a card note. One round is spent per shot: pf2e's Strike roll spends it when
 * the Strike is the weapon's own (`consumeAmmo` in its check path); an NPC's Strike is the `melee` item "Slide Pistol",
 * whose roll spends nothing (no `ammo`, no `expend`), so then the module spends it once (`spendFirearmRound`) after the roll.
 * #2744: a pack NPC's pistol has no loaded `subitems` at all; stat-block-firearm.mjs keeps its rounds (full at the start, one per shot,
 * Reload from the ammo stack) and this file reads and spends those.
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { isJammed, isLoadable, loadedRounds, firearmFunctional } from "./firearm-state.mjs";
import { isStatBlockFirearm, roundsLoaded, spendStatBlockRound } from "./stat-block-firearm.mjs"; // #2744

const slugOf = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const itemSlug = (item) => item?.slug ?? item?.system?.slug ?? slugOf(item?.name);

/** The suffix of the pistol candidate's slug and its `variant`. */
export const PISTOL_VARIANT = "pistol";

/** The actor's slide pistol weapon item (by slug), or null. */
export function pistolWeaponOf(actor, limb = "slide pistol") {
  const wanted = slugOf(limb);
  const pool = Array.isArray(actor?.itemTypes?.weapon) ? actor.itemTypes.weapon : Array.from(actor?.items ?? []).filter((i) => i?.type === "weapon");
  return pool.find((w) => itemSlug(w) === wanted) ?? null;
}

/** A loaded (at least one round), working slide pistol: the option's offer gate. Unknown state is false. */
export function pistolReady(actor, limb = "slide pistol") {
  const weapon = pistolWeaponOf(actor, limb);
  return !!weapon && isLoadable(weapon) && firearmFunctional(weapon) && !isJammed(weapon) && roundsLoaded(actor, weapon) >= 1; // #2744: a stat-block pistol's rounds are the module's count
}

/** `descriptor` with its plan's `strideStrikes` replaced by the pistol Strike, or null (no pistol option on the plan). */
export function pistolPlanOf(descriptor) {
  const option = descriptor?.plan?.strideStrikes?.pistolOption;
  if (!option) return null;
  const { limb, maxStrikes, mapRule, bonusDamage, ranged } = option;
  return {
    ...descriptor,
    plan: { ...descriptor.plan, strideStrikes: { limb, maxStrikes, mapRule, bonusDamage, ranged, perStride: false, endsOnCritFailure: false, option: PISTOL_VARIANT } },
  };
}

/**
 * The descriptor an executed candidate runs: `descriptor` itself unless the candidate is the pistol variant, which
 * needs the pistol option on the plan and a still-ready pistol (a stale pick returns null: nothing is spent).
 */
export function descriptorForCandidate(candidate, descriptor, actor) {
  if (candidate?.variant !== PISTOL_VARIANT) return descriptor;
  const pistol = pistolPlanOf(descriptor);
  return pistol && pistolReady(actor, pistol.plan.strideStrikes.limb) ? pistol : null;
}

/**
 * The pistol move entries (computeNpcMoveEntries' shape, `variant: "pistol"`) for `combatant`'s Rocketing Strafe-like
 * items. `meleeEntries` are the entries already built: the melee option is preferred (not offered here) when it has
 * a posture for two different targets, which is the case where its two Strikes beat one pistol shot.
 */
export function pistolMoveEntries(combat, combatant, targets, actionsRemaining, meleeEntries, core) {
  const actor = combatant?.actor;
  const entries = [];
  for (const item of core.actorActionItems(actor)) {
    const descriptor = core.npcMoveDescriptorFor(combat, combatant, item, actor);
    const pistol = pistolPlanOf(descriptor);
    if (!pistol || pistol.cost > actionsRemaining) continue;
    if (pistol.frequency && !(typeof pistol.frequency.value === "number" && pistol.frequency.value > 0)) continue;
    const slug = core.actionItemSlug(item);
    if (!core.isAbilityRecharged(combat, combatant.id, slug)) continue;
    if (!pistolReady(actor, pistol.plan.strideStrikes.limb)) continue;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridFeet = combat.scene?.grid?.distance ?? 5;
    const budget = core.npcMoveBudget(pistol.plan, core.moverSpeedsOf(actor), gridFeet);
    if (!budget) continue;
    // A target is reachable when the movement plus the Strike's reach covers its distance (the walk and the line are
    // re-resolved at execution, as for any move).
    const reachOf = (actions) => Math.max(0, ...actions.map((a) => a.reachSquares));
    const within = (target, reach) => nearestSquares(combatant, target, gridSize, core.chebyshevSquares) <= budget.squares + reach + 1e-6; // #4441
    const pistolReach = reachOf(core.npcMoveStrikeActions(actor, [pistol.plan.strideStrikes.limb], gridFeet, { ranged: true }));
    // The melee option is preferred when it can Strike two different creatures: this ability's own melee entry offers
    // the walk, and at least two of them are within the movement plus the melee Strikes' reach.
    const melee = meleeEntries.find((e) => e.itemId === item.id && e.kind === "move");
    const meleeReach = reachOf(core.npcMoveStrikeActions(actor, [], gridFeet));
    const meleeTargets = new Set((melee?.validPostures ?? []).filter((v) => within(targets.find((t) => t.id === v.targetId), meleeReach)).map((v) => v.targetId));
    if (meleeTargets.size >= 2) continue;
    const validPostures = [];
    for (const target of targets) {
      if (!pistolReach || !within(target, pistolReach)) continue;
      for (const posture of ["approach", "retreat", "reposition"]) {
        if (core.planNpcMove(combat, combatant, pistol, posture, target).ok) validPostures.push({ posture, targetId: target.id });
      }
    }
    if (!validPostures.length) continue;
    entries.push({
      itemId: item.id, slug: `${slug}:${PISTOL_VARIANT}`, name: item.name, cost: pistol.cost, traits: core.featGatingTraits(item), plan: pistol.plan,
      kind: "move", mode: budget.mode, feet: budget.feet, speedSquares: budget.squares, chain: true, validPostures, variant: PISTOL_VARIANT,
    });
  }
  return entries;
}

/**
 * The pistol Strike's round and card notes for one executeStrideStrikes run. `wrap(roll)` is the Strike roller
 * `(opponent, action, variant) => outcome`: after a Strike that happened (an outcome came back) the round is spent here
 * only when the Strike is not the weapon's own (whose system roll already spent it). `notes()` are the card riders.
 */
export function pistolStrafe(actor, spec, { spendFirearmRound }) {
  const weapon = pistolWeaponOf(actor, spec.limb);
  let spent = 0;
  return {
    wrap: (roll) => async (opponent, action, variant) => {
      const before = weapon ? loadedRounds(weapon) : 0;
      const outcome = await roll(opponent, action, variant);
      if (outcome == null || !weapon) return outcome;
      if (isStatBlockFirearm(actor, weapon)) { if (await spendStatBlockRound(actor, weapon)) spent += 1; return outcome; } // #2744: the stat block's own count
      if (action?.item === weapon || loadedRounds(weapon) < before) spent += before - loadedRounds(weapon); // the roll spent it
      else if (await spendFirearmRound(weapon)) spent += 1;
      return outcome;
    },
    notes: () => [
      spent ? `${spent} round${spent === 1 ? "" : "s"} spent from the slide pistol` : "no round spent",
      "Interact: selects the next loaded chamber (no change to the rounds loaded)",
    ],
  };
}
