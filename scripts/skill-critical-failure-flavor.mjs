/**
 * #604: flavor for a critically-failed skill check (skill-challenge
 * attempts, puzzle-stage checks). Deliberately NOT the pf2e.criticaldeck
 * compendium: that deck's categories and directives are all weapon-Strike
 * specific. This is a small pool of skill-agnostic narrative lines --
 * color, never a mechanical effect.
 */

const FLAVOR_COUNT = 8;

/** One flavor line, localized. `rng` is injectable (cosmetic only). */
export function randomSkillCriticalFailureFlavor(rng = Math.random) {
  const index = Math.min(Math.floor(rng() * FLAVOR_COUNT), FLAVOR_COUNT - 1);
  return game.i18n.localize(`PF2EDC.Dungeon.SkillCriticalFailureFlavor.${index}`);
}

/** Posts the critical-failure chat message for `actorName`'s `skill` check. */
export async function announceSkillCriticalFailure(actorName, skill, deps = {}) {
  const chatCreate = deps.chatCreate ?? ((data) => ChatMessage.create(data));
  const flavor = randomSkillCriticalFailureFlavor(deps.rng);
  await chatCreate({
    content: game.i18n.format("PF2EDC.Dungeon.SkillCriticalFailureChat", {
      name: actorName,
      skill,
      flavor,
    }),
  });
}
