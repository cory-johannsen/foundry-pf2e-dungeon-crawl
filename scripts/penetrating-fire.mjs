/**
 * #2283: the Gunslinger's Penetrating Fire (firearm-state.mjs GUNSLINGER_FEATS): "Choose two targets, one of which would give
 * the other lesser cover against your ranged attacks. Make a single ranged Strike with the required weapon against both
 * targets. This attack ignores any lesser cover the nearer target provides the other. Roll damage only once and apply it to
 * each creature you hit. Penetrating Fire counts as two attacks for your multiple attack penalty."
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there (the Strike roll,
 * the turn state, opponent lookup, line of sight, the defeat seam) arrives as `core`, handed in by the dispatch line in
 * executeGunslingerFeat. The cover readers are pure over the plain input `coverBetween` takes (cover-calc.mjs), which the
 * real coverInputFor builds from the live scene.
 */
import { ammoLoaded, firearmFunctional, isRangedFirearm, maxRangeFeet, wieldedWeapons } from "./firearm-state.mjs";
import { COVER_BONUS, coverBetween } from "./cover-calc.mjs";
import { degreeOfSuccess, isHitOutcome } from "./npc-reactions.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { doubleOnCrit } from "./npc-move-trailing.mjs";
import { rollStrikeDamage } from "./strike-damage.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * Whether the creature `nearId` (a token id in `input.creatures`) on its own gives the target lesser cover: no wall, no cover
 * item and no Take Cover effect counted, only that creature. `input` is the plain input `coverBetween` takes for the FAR
 * target; the nearer foe is one of its `creatures`. A creature two sizes larger gives standard cover, so it is not a pair.
 */
export function lesserCoverFromNear(input, nearId) {
  if (!input || input.lineBlocked) return false;
  const near = (input.creatures ?? []).find((c) => c.id === nearId);
  if (!near) return false;
  return coverBetween({ ...input, creatures: [near], coverCells: [], targetEffectLevel: null, lineBlocked: false }).level === "lesser";
}

/**
 * The cover the far target keeps once the nearer foe's is ignored: `coverBetween` over the same input minus that creature (a
 * wall, a cover item, other creatures and a Take Cover effect still count), plus `extraBonus`, the AC bonus that cover adds
 * beyond what the target's own AC already carries (its Take Cover effect). The input is not mutated.
 */
export function farCoverIgnoringNear(input, nearId) {
  const rest = { ...input, creatures: (input?.creatures ?? []).filter((c) => c.id !== nearId) };
  const result = coverBetween(rest);
  const existing = COVER_BONUS[input?.targetEffectLevel ?? "none"] ?? 0;
  return { ...result, extraBonus: result.level === "noLineOfEffect" ? 0 : Math.max(0, (result.bonus ?? 0) - existing) };
}

/** The wielded weapons `actor` can take Penetrating Fire with: a loaded, working firearm or crossbow. The feat text has no
 * misfire, so this is not gated on the owner-pinned misfire rule. */
export function penetratingFireWeapons(actor) {
  return wieldedWeapons(actor).filter((w) => isRangedFirearm(w) && firearmFunctional(w) && ammoLoaded(w));
}

/** The vocabulary summary line. */
export function penetratingFireSummary({ itemName, nearLabel, farLabel, weaponName }) {
  return `${itemName} (2 actions): shoot ${nearLabel} and ${farLabel}, which stands behind it, with one attack roll from your ${weaponName}; the cover ${nearLabel} gives ${farLabel} is ignored, damage is rolled once and applied to each foe hit, and it counts as two attacks for your multiple attack penalty`;
}
