/**
 * #3266: the Recall Knowledge check of the NPC check-ability family (data/npc-check-abilities.json): an entry whose
 * check is `{ kind: "recallKnowledge", skills }` (Sage's Analysis: "attempting an Arcana, Nature, Occultism, Religion,
 * or Society check against the creature's Recall Knowledge DC"). The module rolls the listed skill with the highest
 * modifier through the system's own Recall Knowledge action (`runRecallKnowledge`), which fills the hidden DC from the
 * target NPC's `identificationDCs` and returns the degree; the entry's outcomes then apply by degree (the check-first
 * mark of #1761, which this entry's `replaces` flag lets end the caster's earlier mark: "or until the sage uses this
 * ability again").
 *
 * Live shape (pf2e 8.7.2, the one tests/magus-analysis-exec.test.mjs documents): `target.actor.identificationDCs` is an
 * NPC-only getter returning `{ skills, standard: { dc }, lore }`; a target without it has no DC, and the ability is then
 * not offered (fail closed). dungeon-combat.mjs (frozen, #2388) and combat-leaves-4.mjs only call in; the host functions
 * arrive as arguments, so this module imports no combat file.
 */
import { bestSkillMod } from "./npc-check-self.mjs";
import { marksOf, outcomesFor, toDegree, allOutcomes } from "./npc-check-abilities.mjs";
import { markEffectsToRemove, MARKED_BY_FLAG, MARK_CASTER_FLAG } from "./npc-marked-target.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const DEGREE_WORDS = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };
const HIT = new Set(["criticalSuccess", "success"]);

/** The listed skill with the highest modifier on `actor` (ties go to the list's order), or null when none is readable. */
export function bestRecallSkill(actor, skills) {
  return bestSkillMod(actor, skills)?.skill ?? null;
}

/** The target's standard Recall Knowledge DC from the live `identificationDCs` getter, or null (none, not a number, a throwing getter). */
export function recallDcOf(target) {
  try {
    const dc = target?.actor?.identificationDCs?.standard?.dc;
    return Number.isFinite(dc) ? dc : null;
  } catch {
    return null;
  }
}

/**
 * Uses a recall entry on `target`: rolls the best listed skill as the system's Recall Knowledge, then applies the degree's
 * outcomes (conditions and effects through `host.applyDegree`, marks through `host.createMark`; a mark with `replaces`
 * removes the caster's earlier marks of the ability once the new one exists). `host`: `recallKnowledge(actor, target, { statistic, dc })`
 * -> `{ rolled, outcome }`, `applyDegree(combat, combatant, item, target, degree, opts)`, `createMark(combatant, item, recipient, target, opts)`.
 * `{ performed: false }` (nothing spent) when no skill is readable, the target has no DC now, or no check could be rolled.
 */
export async function applyNpcRecallCheck({ combat, combatant, item, entry, target }, host) {
  const actor = combatant.actor;
  const skill = bestRecallSkill(actor, entry.check.skills);
  if (!skill || !target || recallDcOf(target) === null) return { performed: false };
  const { rolled, outcome } = await host.recallKnowledge(actor, target, { statistic: skill, dc: recallDcOf(target) });
  if (!rolled) return { performed: false };
  const name = target.name ?? target.actor?.name ?? target.id;
  if (!outcome) return { performed: true, text: `${item.name} (${skill}): rolled with no DC against ${name} -- read the total off the card and apply the effect by hand`, tone: "failure" };
  const outcomes = outcomesFor(entry, outcome);
  const parts = [];
  if (allOutcomes({ outcomes: { [outcome]: outcomes } }).some((o) => o.kind !== "mark")) {
    parts.push(await host.applyDegree(combat, combatant, item, target, toDegree(outcomes), { dc: null }));
  }
  const earlier = [...(actor.itemTypes?.effect ?? [])];
  for (const mark of marksOf(outcomes)) {
    const made = await host.createMark(combatant, item, combatant, target, {
      effectUuid: mark.uuid, markSlug: mark.markSlug, flags: { [MARKED_BY_FLAG]: mark.abilitySlug, [MARK_CASTER_FLAG]: combatant.id },
    });
    parts.push(made ? "marked" : "mark FAILED -- apply by hand");
    if (made && mark.replaces) {
      const old = markEffectsToRemove(earlier, mark.abilitySlug, combatant.id).map((e) => e.id).filter(Boolean);
      try {
        if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
      } catch (err) {
        console.error(`${MODULE_ID} | #3266: ending ${item.name}'s earlier mark failed:`, err?.message ?? err);
        parts.push("the earlier mark was not removed -- remove it by hand");
      }
    }
  }
  const text = parts.filter((t) => t && t !== "no effect").join(", ") || "no effect";
  return { performed: true, text: `${item.name} (${skill} vs ${name}'s Recall Knowledge DC): ${DEGREE_WORDS[outcome] ?? outcome}, ${text}`, tone: HIT.has(outcome) ? "success" : "failure" };
}
