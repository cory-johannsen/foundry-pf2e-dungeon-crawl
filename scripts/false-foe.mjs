/**
 * #2765: the Japalisura's False Foe (pf2e 8.7.2, Bestiary 3; 1 action, divine, incapacitation, mental; once per round). Text: "The japalisura whispers
 * misleading words and falsehoods to one adjacent creature, attempting a Deception check against the target's Perception DC. Critical Success: For 1
 * minute, the target believes that one creature of the japalisura's choice is its mortal foe, spending all its actions to reach and attack that
 * creature. At the end of each of its turns, the target can attempt a Will save (DC 32) to end the effect early. Success: As critical success except
 * the effect ends at the end of the creature's first turn, without the need for a Will save. Failure: The target sees through the japalisura's attempts
 * at misdirection and is temporarily immune to False Foe for 1 day." A critical failure lists no effect: none is applied.
 *
 * The row lives in the group C table (data/npc-ongoing-effects.json) with `check: { skill: "deception", against: "perception" }` and `compulsion:
 * { kind: "attackTarget" }`; the generic executor leaves a check-first row to this file. The record is the ongoing record on a module effect with
 * `chosenId` (the creature the target must attack) and, for a critical success, `endTurnSave` (ongoing-schedule.mjs `runTurnEnd` rolls the Will DC 32
 * save at the end of each of the carrier's turns) or, for a success, `freeAtEndOf: <the target's id>` (its first turn's end frees it). The seam is
 * `ongoingCompulsionOf` (npc-ongoing-effects.mjs) and `compelledCandidates` (sustained-effects.mjs): the Strike against the chosen creature, else a
 * Stride toward it. A player character's turn is a GM whisper (ongoing-schedule.mjs).
 *
 * The chosen creature is the module's pick and an dispatcher ruling: one creature of the japalisura's choice, so the target attacks its own side: the target's nearest ALLY that is not the japalisura (the lower Hit Points on a
 * tie, then the lower id); the text leaves the choice to the japalisura. This module never imports dungeon-combat.mjs (#2388).
 *
 * `core`: detectableOpponents(combat, combatant), combatantAllies(combat, combatant), pf2eDistanceFeet(a, b, gridSize, gridFeet), actionItemSlug(item),
 * featGatingTraits(item), isAbilityRecharged(combat, id, slug), setAbilityRecharge(combat, id, slug, formula), getNpcAbilityImmunityUntil(combat, itemId,
 * targetId), isImmuneToAbility(actor, item), rollSkillTotal(actor, skill) -> { total, natural } | null, degreeVsDc(total, dc, natural) -> 0..3,
 * applyDegree(combat, combatant, item, target, degree, { dc }), createEffect(combatant, item, target, rules, seconds, { name, description, flags }),
 * worldTime?().
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { ongoingEntryFor, getOngoingTable } from "./npc-ongoing-effects.mjs";
import { carriedRecord, durationWords } from "./npc-ongoing-execute.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const FALSE_FOE_FAMILY = "falseFoe";
const DEGREE_BY_INDEX = ["criticalFailure", "failure", "success", "criticalSuccess"];

const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const worldNow = (core) => (typeof core.worldTime === "function" ? core.worldTime() : (globalThis.game?.time?.worldTime ?? 0));
const gridOf = (combat) => [combat.scene?.grid?.size ?? 100, combat.scene?.grid?.distance ?? 5];

/** The reviewed False Foe row that matches `item` (name and hash), or null: a group C row that carries a `check`. */
export function falseFoeEntry(item, table = getOngoingTable()) {
  const entry = ongoingEntryFor(item, table);
  return entry?.check ? entry : null;
}

/** The creature's Perception DC: the live Statistic (`actor.perception.dc.value`), else the prepared number (`system.perception.dc`, pf2e getTraceData). */
function perceptionDcOf(actor) {
  const live = actor?.perception?.dc?.value;
  if (Number.isFinite(live)) return live;
  const prepared = actor?.system?.perception?.dc;
  const n = typeof prepared === "number" ? prepared : prepared?.value;
  return Number.isFinite(n) ? n : null;
}

/**
 * The creature `target` is told is its mortal foe: its nearest ally (not defeated, with a token) that is not the japalisura, the lower Hit Points on a
 * tie in distance, then the lower id; null when it has none. `core`: { combatantAllies, pf2eDistanceFeet }.
 */
export function chooseFoe(combat, target, japalisura, core) {
  const [gridSize, gridFeet] = gridOf(combat);
  const hp = (c) => (Number.isFinite(c.actor?.system?.attributes?.hp?.value) ? c.actor.system.attributes.hp.value : Infinity);
  const ranked = list(core.combatantAllies(combat, target))
    .filter((c) => c?.token && c.actor && !c.isDefeated && c.id !== japalisura?.id && c.id !== target?.id)
    .map((c) => ({ c, d: nearestSquares(target, c, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) })) // #4441
    .sort((a, b) => a.d - b.d || hp(a.c) - hp(b.c) || String(a.c.id).localeCompare(String(b.c.id)));
  return ranked[0]?.c.id ?? null;
}

/** Whether `target` can be chosen now: `{ chosenId }` or null (not adjacent, immune, already carrying it, nothing to point it at). */
function legalTarget(combat, combatant, item, entry, target, core, now) {
  if (!target?.actor || !target.token || target.isDefeated || target.id === combatant.id) return null;
  const [gridSize, gridFeet] = gridOf(combat);
  if (nearestSquares(combatant, target, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) > entry.shape.rangeFeet) return null; // #4441
  if (core.getNpcAbilityImmunityUntil(combat, item.id, target.id) > now || core.isImmuneToAbility?.(target.actor, item)) return null;
  if (carriedRecord(target.actor, entry, combatant.id)) return null;
  const chosenId = chooseFoe(combat, target, combatant, core);
  return chosenId ? { chosenId } : null;
}

const usable = (combat, combatant, item, core) => core.isAbilityRecharged(combat, combatant.id, core.actionItemSlug(item));

/** The vocabulary entries for False Foe: one per adjacent foe it can be used on (null when `entry` is null). Never throws. */
export async function falseFoeEntries(combat, combatant, item, entry, actionsRemaining, core) {
  try {
    if (!entry?.check) return null;
    if (entry.cost > actionsRemaining || !usable(combat, combatant, item, core)) return [];
    const now = worldNow(core);
    const byId = new Map(list(combat.combatants).map((c) => [c.id, c]));
    const [gridSize, gridFeet] = gridOf(combat);
    return list(core.detectableOpponents(combat, combatant))
      .map((c) => ({ c, legal: legalTarget(combat, combatant, item, entry, c, core, now), d: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) })) // #4441
      .filter(({ legal }) => legal)
      .sort((a, b) => a.d - b.d || String(a.c.id).localeCompare(String(b.c.id)))
      .slice(0, 3)
      .map(({ c, legal }) => ({
        itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: FALSE_FOE_FAMILY, cost: entry.cost, traits: core.featGatingTraits(item),
        hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId: c.id, affectedIds: [c.id],
        summary: `${item.name} (${entry.cost} action${entry.cost === 1 ? "" : "s"}): ${nameOf(c)}, Deception against its Perception DC; critical success: it attacks ${nameOf(byId.get(legal.chosenId))} for ${durationWords(entry.degrees.criticalSuccess.recordSeconds)} (Will DC ${entry.save.dc} at the end of each of its turns)`,
      }));
  } catch (err) {
    console.warn(`${MODULE_ID} | #2765: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/** Runs False Foe on `candidate`'s target. Returns `{ performed, text?, tone?, gmNote? }`; `{ performed: false }` (nothing spent) when it no longer holds. Never throws. */
export async function executeFalseFoe(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  try {
    const entry = falseFoeEntry(item);
    if (!entry || entry.cost > (candidate?.cost ?? entry.cost) || !usable(combat, combatant, item, core)) return noop;
    const now = worldNow(core);
    const target = list(combat.combatants).find((c) => c?.id === candidate?.targetId);
    const legal = legalTarget(combat, combatant, item, entry, target, core, now);
    const dc = perceptionDcOf(target?.actor);
    if (!legal || dc === null) return noop;
    const rolled = await core.rollSkillTotal(combatant.actor, entry.check.skill);
    if (!rolled || !Number.isFinite(rolled.total)) return noop;

    // Spend the use: "once per round" (the row's frequency), and the card.
    await core.setAbilityRecharge(combat, combatant.id, core.actionItemSlug(item), entry.rechargeFormula ?? (entry.frequency?.per === "round" ? "1" : null));
    try {
      await item.toMessage?.();
    } catch (err) {
      console.error(`${MODULE_ID} | #2765: posting ${item.name} failed:`, err?.message ?? err);
    }

    const degreeName = DEGREE_BY_INDEX[core.degreeVsDc(rolled.total, dc, rolled.natural)];
    const degree = entry.degrees[degreeName];
    const label = `${item.name}: Deception ${rolled.total} against ${nameOf(target)} (Perception DC ${dc}) is a ${degreeName === "criticalSuccess" ? "critical success" : degreeName === "criticalFailure" ? "critical failure" : degreeName}`;
    const notes = [];
    if (degree.none) {
      // failure: the target sees through it (1 day of immunity); critical failure: the text lists no effect, so nothing is applied
      if (!degree.immuneSeconds) return { performed: true, tone: "neutral", text: `${label}: no listed effect`, gmNote: entry.gmNotes.join("\n") };
      await core.applyDegree(combat, combatant, item, target, degree, { dc: entry.save.dc });
      return { performed: true, tone: "neutral", text: `${label}: ${nameOf(target)} sees through it and is immune to ${item.name} for ${durationWords(degree.immuneSeconds)}`, gmNote: entry.gmNotes.join("\n") };
    }
    const chosen = list(combat.combatants).find((c) => c?.id === legal.chosenId);
    const record = {
      key: entry.key, sourceAbility: entry.name, sourceCombatantId: combatant.id, sourceActorId: combatant.actor?.id ?? null,
      save: { stat: entry.save.stat, dc: entry.save.dc }, grants: [], expiresAt: now + degree.recordSeconds, nextSaveAt: null,
      decay: null, maxValue: null, extendRounds: 0, immuneUntil: null, traits: [...list(item.system?.traits?.value)], outcome: degreeName, grantedItemIds: [],
      chosenId: legal.chosenId, round: combat.round ?? 0, itemId: item.id ?? null,
      ...(degreeName === "criticalSuccess" ? { endTurnSave: true } : { freeAtEndOf: target.id }),
    };
    const ends = degreeName === "criticalSuccess" ? `a Will DC ${entry.save.dc} save at the end of each of its turns may end it early` : "it ends at the end of its first turn";
    const effect = await core.createEffect(combatant, item, target, [], degree.recordSeconds, {
      name: entry.name,
      description: `<p>${entry.name}: believes ${nameOf(chosen)} is its mortal foe, spending all its actions to reach and attack that creature (${durationWords(degree.recordSeconds)}; ${ends}).</p>`,
      flags: { [MODULE_ID]: { agentSelfEffect: true, ongoing: record } },
    });
    if (!effect) notes.push(`${nameOf(target)}: the ${entry.name} record could not be created; track it by hand`);
    notes.push(...entry.gmNotes);
    return {
      performed: true, tone: "success",
      text: `${label}: ${nameOf(target)} believes ${nameOf(chosen)} is its mortal foe and spends all its actions to reach and attack it (${ends})`,
      gmNote: notes.join("\n"),
    };
  } catch (err) {
    console.error(`${MODULE_ID} | #2765: ${item?.name} failed:`, err?.message ?? err);
    return noop;
  }
}
