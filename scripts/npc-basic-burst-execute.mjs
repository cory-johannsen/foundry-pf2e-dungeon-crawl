/**
 * #3481: offering and executing a reviewed basic-save burst (the table of npc-basic-burst.mjs): Sacred Salvo and the other abilities the audit marks
 * fully covered. A troop is ONE creature (#2530): the offer and the execution use the troop's combatant; `troopSegments(actor)` only decides the burst's
 * size (an unreadable count, or a non-troop, is the larger burst). The centre is a foe within the ability's range of the caster (measured from the nearest
 * segment of a troop), the module's own creature-centred burst convention (the area spells' `computeAreaPlacements`, #150); the offer takes the centre
 * that catches the most foes and no ally (and not the user). Execution re-reads everything now and rolls EVERY creature in the burst (an area affects all
 * creatures in it, allies too, the module's #915 convention): each rolls the basic save once, and each damage line is rolled ONCE for the ability, then
 * applied to each creature the line hits (`damageLinesFor`: a trait-limited line, Sacred Salvo's vitality to undead, only to a creature whose live
 * `system.traits.value` Array holds the trait), scaled by that creature's own degree (basic: half, double, none) with the item's own area-damage roll
 * option (areaDamageOptionsFor, #3385).
 *
 * #2388: this file never imports the combat core. `core` (dungeon-combat.mjs BASIC_BURST_CORE): combatantTargets(combat, combatant),
 * combatantAllies(combat, combatant), computeAreaPlacements(combat, centers, foes, allies, radiusFeet), rollSaveWithReactions(combat, caster, target,
 * saveSlug, dc, { traits, area }), saveAreaFor(combat, caster, shape, ctx), applyBasicSaveDamage(roll, outcome, target, attacker, { rollOptions }),
 * pf2eDistanceFeet(tokenA, tokenB, gridSize, gridDistanceFt), actionItemSlug(item) and featGatingTraits(item).
 */
import { basicBurstEntryFor, burstFeetFor, damageLinesFor, BASIC_BURST_FAMILY } from "./npc-basic-burst.mjs";
import { troopSegments, troopTokens } from "./troop-segments.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs";
import { inlineDcBonus } from "./inline-dc-bonus.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const DEGREE_LABEL = { criticalSuccess: "critically succeeds", success: "succeeds", failure: "fails", criticalFailure: "critically fails" };
const SAVE_DEGREE = ["criticalFailure", "failure", "success", "criticalSuccess"];
const live = (c) => c?.token && !c.isDefeated;

/** The item's own action cost (1-3), or null when it is not a 1-3 action activity. */
const costOf = (item) => {
  const n = item?.system?.actions?.value;
  return Number.isInteger(n) && n >= 1 && n <= 3 ? n : null;
};

/** The placements of the burst centred on each foe within range: the foes and allies (the user included, a burst hits its own caster) it catches. */
async function placementsFor(combat, combatant, entry, core) {
  const foes = (core.combatantTargets(combat, combatant) ?? []).filter(live);
  const allies = [...(core.combatantAllies(combat, combatant) ?? []).filter(live), ...(live(combatant) ? [combatant] : [])];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const sources = troopTokens(combatant);
  const inRange = foes.filter((f) => sources.some((s) => core.pf2eDistanceFeet(s, f.token, gridSize, gridDistanceFt) <= entry.rangeFeet));
  if (!inRange.length) return { placements: [], burstFeet: null };
  const burstFeet = burstFeetFor(entry, troopSegments(combatant.actor));
  const centers = inRange.map((f) => ({ centerType: "opponent", centerId: f.id, originToken: f.token }));
  return { placements: (await core.computeAreaPlacements(combat, centers, foes, allies, burstFeet)) ?? [], burstFeet };
}

/** The npcSelf vocabulary entries `item` offers `combatant`: at most one, at the centre within range that catches the most foes and no ally. */
export async function basicBurstEntries(combat, combatant, item, entry, actionsRemaining, core) {
  try {
    const cost = costOf(item);
    if (cost === null || cost > actionsRemaining) return [];
    const { placements, burstFeet } = await placementsFor(combat, combatant, entry, core);
    const best = placements
      .filter((p) => p.affected?.length > 0 && !(p.affectedAllies?.length > 0))
      .reduce((a, b) => (!a || b.affected.length > a.affected.length ? b : a), null);
    if (!best) return [];
    const names = best.affected.map((o) => o.name).join(", ");
    return [{
      itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: BASIC_BURST_FAMILY, cost, traits: core.featGatingTraits(item),
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
      targetId: best.centerId ?? null, centerType: best.centerType, centerId: best.centerId ?? null, affectedIds: best.affected.map((o) => o.id),
      summary: `${item.name} (${cost} action${cost > 1 ? "s" : ""}): ${burstFeet}-foot burst within ${entry.rangeFeet} feet, ${entry.save.type} DC ${entry.save.dc} basic (hits ${names})`,
    }];
  } catch (err) {
    console.warn(`${MODULE_ID} | #3481: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

const damageClass = () => globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");

/** Runs `item` against everyone in the burst centred on `candidate.targetId`. Returns `{ performed, text?, gmNote?, damagedIds? }`. */
export async function executeBasicBurst(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  const entry = basicBurstEntryFor(item);
  const cost = costOf(item);
  if (!entry || cost === null || cost > (candidate?.cost ?? cost)) return noop;
  const aim = (combat.combatants ?? []).find((c) => c.id === candidate?.targetId);
  if (!live(aim)) return noop;
  const { placements, burstFeet } = await placementsFor(combat, combatant, entry, core);
  const placement = placements.find((p) => p.centerId === aim.id);
  const byId = new Map((combat.combatants ?? []).map((c) => [c.id, c]));
  const victims = [...(placement?.affected ?? []), ...(placement?.affectedAllies ?? [])].map((o) => byId.get(o.id)).filter(Boolean);
  if (!victims.length) return noop;

  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #3481: posting ${item.name} failed:`, err?.message ?? err);
  }
  const DamageRoll = damageClass();
  const rolls = new Map(); // "formula|type" -> the one evaluated roll of that line
  const notes = [];
  for (const line of entry.damage) {
    try {
      const roll = new DamageRoll(`(${line.formula})[${line.type}]`);
      await roll.evaluate();
      try {
        await roll.toMessage?.({ flavor: `${item.name}: ${line.formula} ${line.type}` });
      } catch (err) {
        console.warn(`${MODULE_ID} | #3481: posting ${item.name}'s damage roll failed:`, err?.message ?? err);
      }
      rolls.set(`${line.formula}|${line.type}`, roll);
    } catch (err) {
      console.error(`${MODULE_ID} | #3481: rolling ${item.name}'s ${line.formula} ${line.type} failed:`, err?.message ?? err);
      notes.push(`${item.name}: the ${line.formula} ${line.type} roll failed (${err?.message ?? err}); apply it by hand`);
    }
  }
  const slug = core.actionItemSlug(item);
  const dc = entry.save.dc + inlineDcBonus(combatant.actor, slug);
  const area = core.saveAreaFor(combat, combatant, "burst", { centerType: "opponent", centerId: aim.id });
  const lines = [];
  const damagedIds = [];
  for (const victim of victims) {
    try {
      if (!victim.actor?.saves?.[entry.save.type]) continue;
      const outcome = await core.rollSaveWithReactions(combat, combatant, victim, entry.save.type, dc, { traits: item.system?.traits?.value, area });
      if (!SAVE_DEGREE.includes(outcome)) {
        notes.push(`${nameOf(victim)}: no save result; resolve ${item.name} by hand`);
        continue;
      }
      const hits = damageLinesFor(entry, victim.actor).filter((l) => rolls.has(`${l.formula}|${l.type}`)); // a line whose roll failed is the GM note's
      for (const line of hits) await core.applyBasicSaveDamage(rolls.get(`${line.formula}|${line.type}`), outcome, victim, combatant, { rollOptions: areaDamageOptionsFor({ item }) }); // #3385: area iff the item's own text says options:area-damage
      if (hits.length && outcome !== "criticalSuccess") damagedIds.push(victim.id);
      lines.push(`${nameOf(victim)} ${DEGREE_LABEL[outcome]} the ${entry.save.type} save${hits.length ? ` (${hits.map((d) => `${d.formula} ${d.type}`).join(" and ")})` : ""}`);
    } catch (err) {
      console.error(`${MODULE_ID} | #3481: ${item.name} against ${nameOf(victim)} failed:`, err?.message ?? err);
      notes.push(`${nameOf(victim)}: ${item.name} failed (${err?.message ?? err}); resolve it by hand`);
    }
  }
  if (!lines.length && !notes.length) return noop;
  return {
    performed: true, tone: "success", damagedIds,
    text: `${item.name} (${burstFeet}-foot burst): ${lines.join("; ")}`,
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}
