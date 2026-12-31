/**
 * #2846: executing a reviewed area-degree ability (the table of npc-area-degree.mjs): Zogototaru's Thrash. Everything is re-read now, and a
 * use that no longer holds returns `{ performed: false }` with nothing spent. The cone is placed again on the aimed creature and resolves
 * against EVERY creature actually inside it (an area affects all creatures in it, allies too: an ally who walked in after the offer is
 * still rolled; the offer only avoided choosing a placement that already caught one, the module's #915 convention). Each creature rolls the
 * save against the entry's DC (never basic), then takes the degree's damage as ONE pf2e `DamageRoll` (one typed instance per damage term,
 * so each type keeps its own resistance, as the breath family builds it, #2096) and the degree's conditions through the module's own
 * condition path (which also tracks the "for 1 round" expiry). One usage card for the whole cone; the item's Special paragraph (adventure
 * scenery and a riding penalty the module has no model of) is a GM note.
 *
 * #2388: this file never imports the combat core. `core` (dungeon-combat.mjs AREA_DEGREE_CORE): combatantTargets(combat, combatant),
 * combatantAllies(combat, combatant), computeConePlacements(combat, token, opponents, distanceFeet, allies), rollSaveWithReactions(combat,
 * caster, target, saveSlug, dc, { traits, area }), saveAreaFor(combat, caster, shape, ctx), applyDegree(combat, combatant, item, target, degree,
 * { dc }) (applyNpcAbilityDegree), applyDefeatIfReducedToZero(combatant), actionItemSlug(item) and featGatingTraits(item).
 */
import { onceRoll } from "./area-damage-once.mjs"; // #4485
import { segmentViews, segmentLabel } from "./troop-segments.mjs"; // #4383
import { fanOutByTokenIds, affectedSegmentsOf } from "./troop-area-fanout.mjs"; // #4383
import { areaDegreeEntryFor, areaDegreeOutcome, AREA_DEGREE_FAMILY } from "./npc-area-degree.mjs";
import { breathDamageRollFormula } from "./breath-multi-damage.mjs";
import { inlineDcBonus } from "./inline-dc-bonus.mjs";
import { offerEnemyDamageReactions } from "./damage-reactions.mjs"; // #4236: a leaf

const MODULE_ID = "pf2e-dungeon-crawl";
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const DEGREE_LABEL = { criticalSuccess: "critically succeeds", success: "succeeds", failure: "fails", criticalFailure: "critically fails" };
const SAVE_DEGREE = ["criticalFailure", "failure", "success", "criticalSuccess"]; // PF2e degreeOfSuccess 0..3

/** The cone's placements aimed at each foe (`affected` foes, `affectedAllies` allies), the module's own template geometry. */
async function conePlacements(combat, combatant, entry, core) {
  const foes = (core.combatantTargets(combat, combatant) ?? []).filter((c) => c?.token && !c.isDefeated);
  const allies = (core.combatantAllies(combat, combatant) ?? []).filter((c) => c?.token && !c.isDefeated);
  return core.computeConePlacements(combat, combatant.token, foes, entry.shape.distanceFeet, allies);
}

/** The npcSelf vocabulary entries `item` offers `combatant`: at most one, at the best placement that catches no ally (the most foes). */
export async function areaDegreeEntries(combat, combatant, item, entry, actionsRemaining, core) {
  try {
    if (entry.cost > actionsRemaining) return [];
    const placements = (await conePlacements(combat, combatant, entry, core)) ?? [];
    const best = placements
      .filter((p) => p.affected?.length > 0 && !(p.affectedAllies?.length > 0))
      .reduce((a, b) => (!a || b.affected.length > a.affected.length ? b : a), null);
    if (!best) return [];
    const names = best.affected.map((o) => o.name).join(", ");
    return [{
      itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: AREA_DEGREE_FAMILY, cost: entry.cost, traits: core.featGatingTraits(item),
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
      targetId: best.centerId ?? null, centerType: best.centerType, centerId: best.centerId ?? null, affectedIds: best.affected.map((o) => o.id),
      summary: `${item.name} (${entry.cost} action): ${entry.shape.distanceFeet}-foot cone, ${entry.save} DC ${entry.dc}, damage and conditions by degree (hits ${names})`,
    }];
  } catch (err) {
    console.warn(`${MODULE_ID} | #2846: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

const damageClass = () => globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");

/** Runs `item` against everyone in the cone aimed at `candidate.targetId`. Returns `{ performed, text?, gmNote?, damagedIds? }`. */
export async function executeAreaDegree(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  const entry = areaDegreeEntryFor(item);
  if (!entry || entry.cost > (candidate?.cost ?? entry.cost)) return noop;
  const aim = (combat.combatants ?? []).find((c) => c.id === candidate?.targetId);
  if (!aim || aim.isDefeated) return noop;
  const placement = ((await conePlacements(combat, combatant, entry, core)) ?? []).find((p) => p.centerId === aim.id);
  const byId = new Map((combat.combatants ?? []).map((c) => [c.id, c]));
  const caughtEntries = [...(placement?.affected ?? []), ...(placement?.affectedAllies ?? [])];
  // #4383: a troop in the cone saves once per caught segment (the placement recorded which); the placements already leave out the defeated and the user
  const victims = fanOutByTokenIds(caughtEntries.map((o) => byId.get(o.id)).filter(Boolean), affectedSegmentsOf(caughtEntries).affectedSegments, segmentViews);
  if (!victims.length) return noop;

  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2846: posting ${item.name} failed:`, err?.message ?? err);
  }
  const slug = core.actionItemSlug(item);
  const dc = entry.dc + inlineDcBonus(combatant.actor, slug);
  const area = core.saveAreaFor(combat, combatant, "cone", { centerType: placement.centerType, centerId: placement.centerId });
  const lines = [];
  const notes = [];
  const damagedIds = [];
  const rollsByFormula = new Map();
  for (const victim of victims) {
    try {
      if (!victim.actor?.saves?.[entry.save]) continue;
      const outcome = await core.rollSaveWithReactions(combat, combatant, victim, entry.save, dc, { traits: item.system?.traits?.value, area });
      if (!SAVE_DEGREE.includes(outcome)) {
        notes.push(`${nameOf(victim)}: no save result; resolve ${item.name} by hand`);
        continue;
      }
      const { damage, conditions } = areaDegreeOutcome(entry, outcome);
      const parts = [];
      if (damage.length) {
        const formula = breathDamageRollFormula(damage, damage[0].formula, damage[0].type);
        if (!rollsByFormula.has(formula)) { // #4485: ONE roll per damage formula for the cast: victims whose degree gives the same damage share it
          rollsByFormula.set(formula, onceRoll(async () => {
            const r = new (damageClass())(formula);
            await r.evaluate();
            return r;
          }));
        }
        const roll = await rollsByFormula.get(formula)();
        if (!roll) throw new Error("the damage roll failed");
        await offerEnemyDamageReactions(combat, combatant, victim, { damage: roll, token: victim.token }); // dmg-reaction: wired the cone or area ability damage
        await core.applyDefeatIfReducedToZero(victim);
        if (!damagedIds.includes(victim.id)) damagedIds.push(victim.id); // #4383: a troop's segments are one combatant
        parts.push(damage.map((d) => `${d.formula} ${d.type}`).join(" and "));
      }
      if (conditions.length) parts.push(await core.applyDegree(combat, combatant, item, victim, { none: false, conditions }, { dc }));
      lines.push(`${segmentLabel(victim)}${nameOf(victim)} ${DEGREE_LABEL[outcome]} the ${entry.save} save${parts.length ? ` (${parts.join("; ")})` : ", no effect"}`);
    } catch (err) {
      console.error(`${MODULE_ID} | #2846: ${item.name} against ${nameOf(victim)} failed:`, err?.message ?? err);
      notes.push(`${nameOf(victim)}: ${item.name} failed (${err?.message ?? err}); resolve it by hand`);
    }
  }
  if (!lines.length && !notes.length) return noop;
  if (entry.specialNote) notes.push(entry.specialNote);
  return {
    performed: true, tone: "success", damagedIds,
    text: `${item.name}: ${lines.join("; ")}`,
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}
