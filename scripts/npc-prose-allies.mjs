/**
 * #3094: the allies a prose ability reaches in an emanation (Cleansing Earth, Humanitarian Hermit). New code lives here, not in
 * dungeon-combat.mjs (#2388). The emanation is the module's own (`creaturesInEmanation`: edge to edge in squares, a clear line, defeated creatures
 * out); the side is `sameSideAs` (a neutral is on no one's side). The user is not its own ally (the merged spec: "a creature is not its own ally"),
 * which `creaturesInEmanation` already guarantees by never returning the user (nor a defeated creature, nor one with no token).
 */
import { creaturesInEmanation } from "./combat-leaves-2.mjs";
import { sameSideAs } from "./combat-primitives.mjs";

/** The standing allies of `combatant` within `distanceFeet` of it; never throws (an unreadable combat is empty). */
export function alliesInEmanation(combat, combatant, distanceFeet) {
  try {
    return creaturesInEmanation(combat, combatant, { area: { distanceFeet }, subjectFilter: null })
      .filter((c) => sameSideAs(combat, combatant, c)); // the emanation never returns the user, a defeated creature or one with no token
  } catch {
    return [];
  }
}
