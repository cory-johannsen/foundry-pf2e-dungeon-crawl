/**
 * #3215: the self check of the NPC check-ability family (data/npc-check-abilities.json): an entry whose
 * `targets.mode` is "self" rolls a skill for the creature ITSELF against the level-standard DC (Devrin's Cunning
 * Stance, Strategist Stance: "attempt a check; the DC is usually a standard-difficulty DC of your level") and
 * grants the stance effect by degree. It never rolls against, targets or marks a foe. dungeon-combat.mjs (frozen,
 * #2388) and combat-leaves-4.mjs only call in; the logic is here.
 *
 * The first half is pure (the DC and the skill pick). The Foundry half (the roll, the effect, the lockout) takes its
 * host functions as arguments, so this module imports nothing from the combat files.
 */
import { simpleDcForLevel } from "./skill-challenge-mechanics.mjs";

/** The standard-difficulty DC of `level` (GM Core "DC by level", the same table as the simple DC of a level). */
export function levelStandardDc(level) {
  return simpleDcForLevel(level);
}

/**
 * The listed skill with the best modifier on `actor`: `{ skill, mod }`, or null when none is readable. A skill is
 * read from `actor.skills[slug].mod` (Lore skills are keyed by slug there too), else `actor.getStatistic(slug).mod`;
 * a non-number is unreadable. The first listed wins a tie.
 */
export function bestSkillMod(actor, skills) {
  let best = null;
  for (const skill of skills ?? []) {
    let mod = actor?.skills?.[skill]?.mod;
    if (!Number.isFinite(mod)) {
      try {
        mod = actor?.getStatistic?.(skill)?.mod;
      } catch {
        mod = null;
      }
    }
    if (Number.isFinite(mod) && (best === null || mod > best.mod)) best = { skill, mod };
  }
  return best;
}
