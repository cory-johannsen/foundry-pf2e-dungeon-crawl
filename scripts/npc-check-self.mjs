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
import { degreeOfSuccess } from "./npc-reactions.mjs";
import { allOutcomes, immunityToWrite, outcomesFor, toDegree } from "./npc-check-abilities.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const DEGREE_WORDS = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };
const HIT = new Set(["criticalSuccess", "success"]);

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

const levelOf = (actor) => {
  const level = actor?.level ?? actor?.system?.details?.level?.value;
  return Number.isFinite(level) ? level : 0;
};

/** The stance effect names the entry grants ("Stance: Devrin's Cunning Stance"). */
const grantedNames = (entry) => allOutcomes(entry).filter((o) => o.kind === "grantEffect").map((o) => o.name);

/** Whether the creature is already in this stance: an effect from this feat item, or one of the entry's own name. */
function inStance(actor, item, entry) {
  const names = grantedNames(entry);
  return (actor?.itemTypes?.effect ?? []).some((e) => (item?.uuid && e.system?.context?.origin?.item === item.uuid) || names.includes(e.name));
}

/**
 * The offer of a self entry: `{ entry, targets: [combatant] }` (the marshal itself, never a foe) or null. Null while the
 * critical-failure lockout window is live (`immunityUntil` is its world-time end, read by the caller from the existing
 * per-(item, target) window with the marshal as the target), when the stance is already on the creature, or when none of
 * the entry's skills is readable. The creature in ANOTHER stance is still offered this one: entering it ends that one.
 */
export function selfCheckCandidate({ entry, item, combatant, now, immunityUntil }) {
  if (entry?.targets?.mode !== "self" || !combatant?.actor) return null;
  if (Number.isFinite(immunityUntil) && immunityUntil > now) return null;
  if (inStance(combatant.actor, item, entry)) return null;
  if (!bestSkillMod(combatant.actor, entry.check.skills)) return null;
  return { entry, targets: [combatant] };
}

/** The result of one roll: `{ dc, degree, outcomes }` (the level-standard DC of the actor, the natural 1 / 20 step). Pure. */
export function resolveSelfCheck({ entry, actor, rolled }) {
  const dc = levelStandardDc(levelOf(actor));
  const degree = degreeOfSuccess(rolled.total, dc, rolled.natural ?? null);
  return { dc, degree, outcomes: outcomesFor(entry, degree) };
}

/**
 * Uses a self entry: rolls the better listed skill, grants the degree's stance effect on the marshal (ending the stance it
 * was in), and on a critical failure records the lockout window. `host` carries the combat file's functions:
 * `rollSkillTotal(actor, skill)`, `applyDegree(combat, combatant, item, target, degree, opts)` (applyNpcAbilityDegree),
 * `setImmunity(combat, itemId, targetId, worldTimeExpiry)`, `findActiveStanceEffectId(actor)` and an optional `now()`.
 * No foe is rolled against, targeted or given a window. A failed grant is reported, never thrown.
 */
export async function applyNpcSelfCheck({ combat, combatant, item, entry }, host) {
  const actor = combatant.actor;
  const pick = bestSkillMod(actor, entry.check.skills);
  if (!pick) return { performed: false };
  const rolled = await host.rollSkillTotal(actor, pick.skill);
  if (!rolled) return { performed: false };
  const { dc, degree, outcomes } = resolveSelfCheck({ entry, actor, rolled });
  const now = host.now ? host.now() : (globalThis.game?.time?.worldTime ?? 0);
  let text = "no effect";
  if (outcomes.length) {
    const previous = await host.findActiveStanceEffectId(actor);
    try {
      text = (await host.applyDegree(combat, combatant, item, combatant, toDegree(outcomes), { dc: null })) || "no effect";
    } catch (err) {
      console.error(`${MODULE_ID} | #3215: granting ${item.name} failed:`, err?.message);
      text = "FAILED -- apply by hand";
    }
    if (previous && text !== "FAILED -- apply by hand") {
      try {
        await actor.deleteEmbeddedDocuments("Item", [previous]); // entering a stance ends the one the creature was in
      } catch (err) {
        console.error(`${MODULE_ID} | #3215: ending the previous stance failed:`, err?.message);
      }
    }
  }
  const window = immunityToWrite(entry, degree);
  if (window) {
    await host.setImmunity(combat, item.id, combatant.id, now + window.seconds);
    text = `${text === "no effect" ? "" : `${text}, `}can't use it again for ${Math.round(window.seconds / 60)} minute${window.seconds === 60 ? "" : "s"}`;
  }
  return { performed: true, text: `${item.name} (${pick.skill} ${rolled.total} vs DC ${dc}): ${DEGREE_WORDS[degree]}, ${text}`, tone: HIT.has(degree) ? "success" : "failure" };
}
