/**
 * #2382: offering and executing a reviewed ended-by ability (the table of npc-ended-by.mjs): Hair Snare, Ravenous Earthunholy, Amber Strikes,
 * Cone of Chalk, Viscous Choke, both Stick a Fork in It texts, Web Burst, Hydraulic Asphyxiation, Rootbound and (#1350) Extract Memory. Everything is re-read now, and a
 * use that no longer holds returns `{ performed: false }` with nothing spent.
 *
 * Per target: the save through the module's own save path, then the degree's conditions through its own degree path (`core.applyDegree`, which also
 * tracks a timed condition's expiry: Rootbound's "until the start of the gathlain's next turn", Cone of Chalk's and Hydraulic Asphyxiation's "1 round",
 * Splash's "until the end of its next turn"), then, for a degree that holds the victim until an Escape or Interact actions end it (or a penalty that
 * only an effect can carry), ONE module effect on the victim carrying the record (`flags.pf2e-dungeon-crawl.endedBy`, see npc-ended-by.mjs) and the
 * penalty's own FlatModifier rules. The conditions this use created are listed in the record's `grantedItemIds`, so an Escape or the last Interact
 * takes back only them. A repeat Hair Snare by the same korred first ends the earlier snare (the record's `replaces`).
 *
 * The AI victim's Escape is flash-web.mjs's generalised Escape (webDeps in combat-leaves-3.mjs reads the record's DC); its Interact is
 * `endedByInteractCandidates` / `executeInteract` below (an adjacent AI ally may take it toward a "victimOrAdjacent" count); a player's Interact is
 * counted by the GM's whispered button (ended-by-gm-card.mjs), which calls `countInteract`.
 *
 * #2388: this file never imports the combat core. `core` (dungeon-combat.mjs ENDED_BY_CORE): detectableOpponents(combat, combatant),
 * pf2eDistanceFeet(a, b, gridSize, gridFeet), actionItemSlug(item), featGatingTraits(item), isAbilityRecharged(combat, id, slug),
 * setAbilityRecharge(combat, id, slug, formula), isImmuneToAbility(actor, item), rollSave(combatant, target, item, { save, dc, traits, rollOptions,
 * area }) -> degree name | null, applyDegree(combat, combatant, item, target, degree, { dc }), createEffect(combatant, item, target, rules, seconds,
 * { name, description, flags }), computeConePlacements(combat, token, opponents, distanceFeet, allies), combatantAllies(combat, combatant),
 * getAgentTurnState(combat, id), lastActionSatisfies(lastAction, predicates), rollTotal(formula) -> number, applyFall(combat, target, fall),
 * loseAirDeps() -> { startSuffocating, announce }, interactCard(effect, target) (posts the GM's whispered Interact card).
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { ENDED_BY_FAMILY, endedByEntryFor, endedByOf, endedByEffects, freeEndedBy, interactStep, ASSUMED_RANGE_FEET } from "./npc-ended-by.mjs";
import { inlineDcBonus } from "./inline-dc-bonus.mjs";
import { findSaveOutcomeEffects, createRemainingAir } from "./save-outcome-effects.mjs";
import { breathesAir } from "./submerged-regions.mjs";
import { subtractAir } from "./breath-math.mjs";
import { dropToZero, restoreAir } from "./breath-hooks.mjs";
import { fallDamage } from "./area-move.mjs";
import { isHelplessTarget } from "./npc-helpless-target.mjs"; // #1350

const MODULE_ID = "pf2e-dungeon-crawl";
import { troopHasCondition, segmentViews, segmentLabel } from "./troop-segments.mjs"; // #3480; #4393
import { fanOutByTokenIds, affectedSegmentsOf } from "./troop-area-fanout.mjs"; // #4393

export { ENDED_BY_FAMILY };
const NEAREST_TARGETS = 3;
const ADJACENT_FEET = 5;
const DEGREE_LABEL = { criticalSuccess: "critically succeeds", success: "succeeds", failure: "fails", criticalFailure: "critically fails" };
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];
const nameOf = (c) => `${segmentLabel(c)}${c?.name ?? c?.actor?.name ?? c?.id ?? "a creature"}`; // #4393: a troop segment view reads "segment i of n: "
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);
const titleCase = (s) => String(s).replace(/(^|-)([a-z])/g, (_m, a, b) => (a ? " " : "") + b.toUpperCase());
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

/** The combatants that are player characters (the GM counts their Interacts), by the module's own "agent controlled" flag. */
export const isAiControlled = (combatant) => combatant?.getFlag?.(MODULE_ID, "agentControlled") === true;

const hasCondition = (actor, slug) => troopHasCondition(actor, slug);
/** #1350: the live condition reader of the Requirements gate (combat-primitives actorHasCondition): `actor.conditions` is a Collection (or Set or Array) of
 * condition items carrying `slug`; `getCondition` is the fallback for an actor that exposes only that. */
const holdsCondition = (actor, slug) => troopHasCondition(actor, slug);

/** The row's range in feet: its own, or the named OWNER APPROVAL NEEDED constant where the text states none; null when neither (not offered). */
const rangeOf = (entry) => entry.shape.rangeFeet ?? ASSUMED_RANGE_FEET[entry.key] ?? null;

/** The Remaining Air effect a creature holds from a submerged Region (#1201): "fully submerged ... and holding its breath". Unreadable is no. */
const submergedAir = (actor) => findSaveOutcomeEffects(actor, "remainingAir").find((e) => e.flags?.[MODULE_ID]?.saveOutcome?.submerged === true) ?? null;

/** The Strike the combatant's previous action was, as `{ targetId, critical }`, or null (a miss, no Strike, a stale record). */
function lastStrike(combat, combatant, core) {
  try {
    const last = core.getAgentTurnState(combat, combatant.id)?.lastAction ?? null;
    if (!core.lastActionSatisfies(last, [{ type: "lastStrikeHit" }])) return null;
    return last.strike.targetId ? { targetId: last.strike.targetId, critical: last.strike.degree === "criticalSuccess" } : null;
  } catch {
    return null;
  }
}

/** The option `entry` uses against `target`: Crystallize, else Inject, else Splash (the first whose skip condition does not already hold). */
export function chosenOption(entry, target) {
  if (!entry.options) return null;
  return entry.options.find((o) => !o.skipIf || !hasCondition(target?.actor, o.skipIf)) ?? null;
}

const savedOf = (entry, option) => (option ? option.save : entry.save);
const degreesOf = (entry, option) => (option ? option.degrees : entry.degrees);

function usableNow(combat, combatant, item, entry, core) {
  const freq = item.system?.frequency;
  if (entry.frequency?.per === "day" && freq && typeof freq.value === "number" && !(freq.value > 0)) return false;
  return core.isAbilityRecharged(combat, combatant.id, core.actionItemSlug(item));
}

/** The earlier effect(s) of this ability's key that `target` still carries from this source, for the "not offered again" rule. */
const carriedFrom = (target, entry, sourceId) => endedByEffects(target.actor).filter((e) => endedByOf(e).key === entry.key && endedByOf(e).source?.combatantId === sourceId);

/** Why `target` cannot be chosen now, or null when it can. */
function illegalReason(combat, combatant, item, entry, target, core, strike) {
  if (!target?.actor || !target.token || target.isDefeated || target.id === combatant.id) return "gone";
  if (core.isImmuneToAbility?.(target.actor, item)) return "immune";
  if (entry.targetFilter === "airBreathing" && !breathesAir(target.actor)) return "doesNotBreatheAir";
  if (entry.requires === "lastStrike" && strike?.targetId !== target.id) return "notTheStrike";
  if (entry.requires === "submergedBreathHolding" && !submergedAir(target.actor)) return "notSubmerged";
  if (entry.requires === "helplessTarget" && !isHelplessTarget(target.actor, holdsCondition)) return "notHelpless"; // #1350: Extract Memory, Grabbed, Paralyzed, Restrained or Unconscious
  if (!entry.replaces && carriedFrom(target, entry, combatant.id).length) return "carrying";
  if (entry.requires === "lastStrike" && !chosenOption(entry, target)) return "noOption";
  return null;
}

/** The requirement that depends on the user, not the target. */
function requirementHolds(entry, combatant, strike) {
  if (entry.requires === "notFlying") return !((Number(combatant.token?.elevation) || 0) > 0); // "isn't using their wings to fly": a token above the ground is flying
  if (entry.requires === "lastStrike") return strike !== null;
  return true;
}

function foesInRange(combat, combatant, item, entry, core, strike) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const range = rangeOf(entry);
  const pool = entry.requires === "lastStrike" ? list(combat.combatants).filter((c) => c?.id === strike?.targetId) : core.detectableOpponents(combat, combatant);
  return pool
    .filter((c) => !illegalReason(combat, combatant, item, entry, c, core, strike))
    .map((c) => ({ c, d: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) })) // #4441
    .filter(({ d }) => (entry.requires === "lastStrike" ? true : range !== null && d <= range))
    .sort((a, b) => a.d - b.d || String(a.c.id).localeCompare(String(b.c.id)))
    .map(({ c }) => c);
}

async function conePlacements(combat, combatant, entry, core) {
  const foes = list(core.detectableOpponents(combat, combatant)).filter((c) => c?.token && !c.isDefeated);
  const allies = list(core.combatantAllies?.(combat, combatant)).filter((c) => c?.token && !c.isDefeated);
  return (await core.computeConePlacements(combat, combatant.token, foes, entry.shape.rangeFeet, allies)) ?? [];
}

/** The effect a degree puts on the target, in words: "Immobilized, ended by Escape DC 21". */
export function describeDegree(degree) {
  if (!degree || degree.none) return "no effect";
  const parts = [
    ...degree.conditions.map((c) => `${titleCase(c.slug)}${c.value != null ? ` ${c.value}` : ""}`),
    ...degree.penalties.map((p) => `${p.value} ${p.type} penalty to ${p.selectors.join(", ")}`),
    ...(degree.holdBreath ? ["must hold its breath"] : []),
    ...(degree.airLoss ? [`loses ${degree.airLoss.multiplier === 2 ? "twice " : ""}${degree.airLoss.formula} rounds of air`] : []),
  ];
  const eb = degree.endedBy;
  const ends = [];
  if (eb?.escape) ends.push(`Escape DC ${eb.escape.dc}`);
  if (eb?.interact) ends.push(`${eb.interact.needed} Interact action${eb.interact.needed === 1 ? "" : "s"} by ${eb.interact.by === "victim" ? "the victim" : "the victim or an adjacent creature"}`);
  return `${parts.join(", ") || "no effect"}${ends.length ? `, ended by ${ends.join(" or ")}` : ""}`;
}

function vocabularyEntry(item, entry, core, { targetId, affectedIds, summary, cost }) {
  return {
    itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: ENDED_BY_FAMILY, cost, traits: core.featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId, affectedIds, summary,
  };
}

/** The npcSelf vocabulary entries `item` offers `combatant`: one per legal target (the nearest few) for a single-target text, one at the best
 * ally-free placement for a cone, the Strike's own target for Amber Strikes. Never throws. */
export async function endedByEntries(combat, combatant, item, entry, actionsRemaining, core) {
  try {
    const strike = entry.requires === "lastStrike" ? lastStrike(combat, combatant, core) : null;
    // "Amber Strikes is a free action if the previous attack was a critical hit".
    const cost = entry.requires === "lastStrike" && strike?.critical ? 0 : entry.cost;
    if (cost > actionsRemaining || !usableNow(combat, combatant, item, entry, core) || !requirementHolds(entry, combatant, strike)) return [];
    const describe = (target) => {
      const option = chosenOption(entry, target);
      const save = savedOf(entry, option);
      const worst = degreesOf(entry, option).failure;
      return `${option ? `${option.name}: ` : ""}${save ? `${titleCase(save.stat)} DC ${save.dc}` : "no save"}: failure ${describeDegree(worst)}`;
    };
    if (entry.shape.type === "single") {
      return foesInRange(combat, combatant, item, entry, core, strike).slice(0, NEAREST_TARGETS).map((foe) =>
        vocabularyEntry(item, entry, core, {
          cost, targetId: foe.id, affectedIds: [foe.id],
          summary: `${item.name} (${cost} action${cost === 1 ? "" : "s"}): ${nameOf(foe)}, ${describe(foe)}`,
        }));
    }
    const byId = new Map(list(combat.combatants).map((c) => [c.id, c]));
    const placements = (await conePlacements(combat, combatant, entry, core))
      .map((p) => ({ p, hit: (p.affected ?? []).map((o) => byId.get(o.id)).filter((c) => c && !illegalReason(combat, combatant, item, entry, c, core, strike)) }))
      .filter(({ p, hit }) => hit.length > 0 && !(p.affectedAllies?.length > 0));
    const best = placements.reduce((a, b) => (!a || b.hit.length > a.hit.length ? b : a), null);
    if (!best) return [];
    return [vocabularyEntry(item, entry, core, {
      cost, targetId: best.p.centerId ?? null, affectedIds: best.hit.map((c) => c.id),
      summary: `${item.name} (${cost} actions): ${entry.shape.rangeFeet}-foot cone, ${describe(best.hit[0])} (hits ${best.hit.map(nameOf).join(", ")})`,
    })];
  } catch (err) {
    console.warn(`${MODULE_ID} | #2382: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

// --- applying -------------------------------------------------------------------------------------------------------

/** The escape DC a degree carries (an `assumed` DC is the ability's own, flagged OWNER APPROVAL NEEDED in npc-ended-by.mjs). */
const escapeOf = (degree) => (degree.endedBy?.escape ? { dc: degree.endedBy.escape.dc } : null);

function buildRecord(entry, combatant, item, degree, outcome, grantedIds, airEffectId) {
  const eb = degree.endedBy;
  return {
    key: entry.key, sourceAbility: entry.name,
    source: { combatantId: combatant.id, actorId: combatant.actor?.id ?? null, itemName: item.name },
    escape: escapeOf(degree),
    interact: eb?.interact ? { needed: eb.interact.needed, done: 0, by: eb.interact.by, then: eb.interact.then } : null,
    replaces: entry.replaces ? entry.key : null,
    grantedItemIds: grantedIds, airEffectId: airEffectId ?? null, outcome,
  };
}

const penaltyRules = (degree) => degree.penalties.flatMap((p) => p.selectors.map((selector) => ({ key: "FlatModifier", selector, type: p.type, value: p.value })));

const conditionIds = (actor, degree, before) =>
  degree.conditions.map((c) => actor?.getCondition?.(c.slug)).filter((cond) => cond?.id && !before.has(cond.id)).map((cond) => cond.id);

/** Ends the earlier effects of `entry` this source still has anywhere in the combat (Hair Snare: the previous snare drops). */
async function dropEarlier(combat, combatant, entry) {
  for (const other of list(combat.combatants)) {
    for (const effect of endedByEffects(other.actor)) {
      const rec = endedByOf(effect);
      if (rec.replaces === entry.key && rec.source?.combatantId === combatant.id) await freeEndedBy(other.actor, effect);
    }
  }
}

/** Takes `rounds` of air off the victim's Remaining Air, running out through the breath machinery; returns a phrase. */
async function loseAir(target, rounds, core) {
  const air = findSaveOutcomeEffects(target.actor, "remainingAir")[0];
  if (!air) return "no air to lose";
  const next = subtractAir(air.system?.badge?.value ?? 0, rounds);
  if (next > 0) {
    await air.update({ "system.badge.value": next });
    return `loses ${rounds} round${rounds === 1 ? "" : "s"} of air (${next} left)`;
  }
  const dropped = await dropToZero({ actor: target.actor, name: nameOf(target) }, core.loseAirDeps());
  return dropped ? `loses ${rounds} round${rounds === 1 ? "" : "s"} of air and runs out` : `loses ${rounds} round${rounds === 1 ? "" : "s"} of air`;
}

/** #4448: `granted` (segment token id -> condition ids) onto the record of `effect` and onto every other segment's copy of the same record (same key, same source). */
async function writeGrantedMap(effect, record, granted) {
  const next = { ...record, grantedBySegment: { ...granted } };
  await effect.setFlag(MODULE_ID, "endedBy", next);
  const holder = effect.actor ?? effect.parent ?? null;
  for (const other of list(holder?.otherSegments)) {
    for (const copy of list(other?.itemTypes?.effect)) {
      const rec = endedByOf(copy);
      if (rec && rec.key === record.key && rec.source?.combatantId === record.source?.combatantId) await copy.setFlag(MODULE_ID, "endedBy", next);
    }
  }
}

/** Resolves `item` against one target. Returns `{ line, notes }`. */
async function resolveTarget(combat, combatant, item, entry, option, target, core, dc, ctx = { recorded: new Set(), granted: {}, effects: [] }) {
  const notes = [];
  const save = savedOf(entry, option);
  const degrees = degreesOf(entry, option);
  let outcome = "failure";
  let label = `${nameOf(target)} is hit`;
  if (save) {
    const rolled = await core.rollSave(combatant, target, item, { save: save.stat, dc, traits: [...list(item.system?.traits?.value)], rollOptions: [], ...(entry.shape.type === "cone" ? { area: true } : {}) });
    if (!DEGREES.includes(rolled)) return { line: `${nameOf(target)}: no save result`, notes: [`${nameOf(target)}: no save result; resolve ${item.name} by hand`] };
    outcome = rolled;
    label = `${nameOf(target)} ${DEGREE_LABEL[outcome]} the ${titleCase(save.stat)} DC ${dc} save`;
  }
  const degree = degrees[outcome];
  if (degree.none) return { line: `${label} (no effect)`, notes };
  if (entry.replaces) await dropEarlier(combat, combatant, entry);

  const before = new Set(list(target.actor?.itemTypes?.condition).map((c) => c.id));
  const applied = await core.applyDegree(combat, combatant, item, target, { none: false, conditions: degree.conditions, penalties: [], immuneSeconds: null }, { dc });
  const grantedIds = conditionIds(target.actor, degree, before);
  if (target.segmentTokenId != null && grantedIds.length) ctx.granted[target.segmentTokenId] = grantedIds; // #4393/#4448: what each troop segment was given, by SEGMENT TOKEN id (the segments' synthetic actors share the base actor's id), so freeing the effect reaches every segment
  const extras = [];
  let airEffectId = null;
  if (degree.holdBreath) {
    const airBefore = new Set(findSaveOutcomeEffects(target.actor, "remainingAir").map((e) => e.id));
    try {
      const air = await createRemainingAir(target.actor);
      if (air.created) {
        airEffectId = findSaveOutcomeEffects(target.actor, "remainingAir").find((e) => !airBefore.has(e.id))?.id ?? null;
        extras.push(`holds its breath (${air.rounds} rounds of air)`);
      } else extras.push(`${air.reason} (its air count is kept)`);
    } catch (err) {
      notes.push(`${nameOf(target)}: Remaining Air could not be created (${err?.message ?? err}); add the Remaining Air effect by hand.`);
    }
  }
  if (degree.airLoss) {
    const rounds = (await core.rollTotal(degree.airLoss.formula)) * degree.airLoss.multiplier;
    extras.push(await loseAir(target, rounds, core));
  }
  if (degree.falls && (Number(target.token?.elevation) || 0) > 0) {
    const feet = Number(target.token.elevation);
    try {
      await target.token.update({ elevation: 0 });
      const fall = fallDamage(feet);
      if (fall.damage > 0) await core.applyFall(combat, target, fall);
      extras.push(`falls ${feet} ft${fall.damage > 0 ? ` for ${fall.damage} bludgeoning damage` : ""}`);
    } catch (err) {
      notes.push(`${nameOf(target)}: the fall could not be applied (${err?.message ?? err}); move it to the ground and apply the damage by hand.`);
    }
  }
  const needsEffect = Boolean(degree.endedBy) || degree.penalties.length > 0;
  if (needsEffect && !ctx.recorded.has(target.id)) {
    ctx.recorded.add(target.id); // #4393: ONE record per troop (it is copied onto every segment)
    const record = buildRecord(entry, combatant, item, degree, outcome, grantedIds, airEffectId);
    const words = describeDegree(degree);
    const effect = await core.createEffect(combatant, item, target, penaltyRules(degree), degree.endedBy?.recordSeconds ?? null, {
      name: entry.name,
      description: `<p>${esc(entry.name)}: ${esc(words)}.${record.interact ? ` Interact actions so far: ${record.interact.done} of ${record.interact.needed}.` : ""}</p>`,
      flags: { [MODULE_ID]: { agentSelfEffect: true, endedBy: record } },
    });
    if (effect && target.segmentTokenId != null) ctx.effects.push({ effect, record });
    if (!effect) notes.push(`${nameOf(target)}: the ${entry.name} record could not be created; track it by hand`);
    else if (record.interact && !isAiControlled(target)) {
      // a player's Interact cannot be observed: the GM counts it with a whispered button
      try {
        await core.interactCard?.(effect, target);
      } catch (err) {
        console.error(`${MODULE_ID} | #2382: the Interact card for ${entry.name} failed:`, err?.message ?? err);
      }
    }
  }
  return { line: `${label} (${describeDegree(degree)}${extras.length ? `; ${extras.join("; ")}` : ""}; ${applied})`, notes };
}

/** Runs `item` against `candidate`'s target (a cone against every foe in it). Returns `{ performed, text?, gmNote?, tone? }`. */
export async function executeEndedBy(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  const entry = endedByEntryFor(item);
  if (!entry) return noop;
  const strike = entry.requires === "lastStrike" ? lastStrike(combat, combatant, core) : null;
  const cost = entry.requires === "lastStrike" && strike?.critical ? 0 : entry.cost;
  if (cost > (candidate?.cost ?? cost) || !usableNow(combat, combatant, item, entry, core) || !requirementHolds(entry, combatant, strike)) return noop;
  const byId = new Map(list(combat.combatants).map((c) => [c.id, c]));
  let targets;
  let segmentIds = null; // #4393: { combatant id: [caught segment token ids] } for a cone
  if (entry.shape.type === "cone") {
    const aim = byId.get(candidate?.targetId);
    if (!aim || aim.isDefeated) return noop;
    const placement = (await conePlacements(combat, combatant, entry, core)).find((p) => p.centerId === aim.id);
    if (list(placement?.affectedAllies).length) return noop;
    targets = list(placement?.affected).map((o) => byId.get(o.id)).filter(Boolean);
    segmentIds = affectedSegmentsOf(list(placement?.affected)).affectedSegments ?? null; // #4393
  } else {
    targets = [byId.get(candidate?.targetId)].filter(Boolean);
  }
  targets = targets.filter((t) => !illegalReason(combat, combatant, item, entry, t, core, strike));
  targets = fanOutByTokenIds(targets, segmentIds, segmentViews); // #4393: one entry per caught segment of a troop, each with its own save
  if (entry.shape.type === "single" && entry.requires !== "lastStrike") {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridFeet = combat.scene?.grid?.distance ?? 5;
    const range = rangeOf(entry);
    targets = targets.filter((t) => range !== null && nearestSquares(combatant, t, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) <= range); // #4441
  }
  if (!targets.length) return noop;

  // Spend the use: a counted frequency or a recharging ability.
  const uses = item.system?.frequency?.value;
  if (entry.frequency?.per === "day" && typeof uses === "number") await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
  if (entry.rechargeFormula) await core.setAbilityRecharge(combat, combatant.id, core.actionItemSlug(item), entry.rechargeFormula);
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2382: posting ${item.name} failed:`, err?.message ?? err);
  }

  const lines = [];
  const notes = [];
  const ctx = { recorded: new Set(), granted: {}, effects: [] };
  for (const target of targets) {
    try {
      const option = chosenOption(entry, target);
      const save = savedOf(entry, option);
      const dc = save ? save.dc + inlineDcBonus(combatant.actor, core.actionItemSlug(item)) : null;
      const r = await resolveTarget(combat, combatant, item, entry, option, target, core, dc, ctx);
      lines.push(`${option ? `${option.name}: ` : ""}${r.line}`);
      notes.push(...r.notes);
    } catch (err) {
      console.error(`${MODULE_ID} | #2382: ${item.name} against ${nameOf(target)} failed:`, err?.message ?? err);
      notes.push(`${nameOf(target)}: ${item.name} failed (${err?.message ?? err}); resolve it by hand`);
    }
  }
  for (const { effect, record } of ctx.effects) { // #4393/#4448: EVERY segment's copy of the troop's record names every segment's granted conditions (by segment token id)
    try {
      if (Object.keys(ctx.granted).length > 1) await writeGrantedMap(effect, record, ctx.granted);
    } catch (err) {
      console.error(`${MODULE_ID} | #4393: recording ${entry.name}'s per-segment conditions failed:`, err?.message ?? err);
    }
  }
  notes.push(...entry.gmNotes);
  return { performed: true, tone: "success", text: `${item.name}: ${lines.join("; ")}`, gmNote: notes.join("\n") };
}

// --- Interact ---------------------------------------------------------------------------------------------------------

/** One Interact toward `effect`'s record on `holder`'s actor (the victim): counts it, and on the last one ends the effect or rolls the follow-up
 * save. `core.rollSave` rolls it for the victim; a pass ends the effect, a failure keeps it and restarts the count. Returns a phrase for the card,
 * or null when the effect is not live or has no Interact count. Never throws. */
export async function countInteract(combat, holder, effect, core) {
  try {
    const record = endedByOf(effect);
    if (!record?.interact || !endedByEffects(holder.actor).some((e) => e.id === effect.id)) return null;
    if ((record.interact.done ?? 0) >= record.interact.needed) return null;
    const step = interactStep(record);
    const name = record.sourceAbility;
    if (!step.finished) {
      await effect.setFlag(MODULE_ID, "endedBy", step.record);
      return `${name}: Interact ${step.record.interact.done} of ${record.interact.needed}`;
    }
    if (step.followUp === "end") {
      await endEffect(holder, effect, record, core);
      return `${name}: the last Interact; it ends`;
    }
    const { saveStat, dc, bonus } = step.followUp;
    // The +2 circumstance bonus is applied as a DC lowered by the same amount: the degree of success is the same (a natural 20 or 1 moves it the same way).
    const source = list(combat.combatants).find((c) => c?.id === record.source?.combatantId) ?? holder;
    const item = list(source.actor?.items).find((i) => i?.name === record.source?.itemName) ?? { name, system: { traits: { value: [] } } };
    const rolled = await core.rollSave(source, holder, item, { save: saveStat, dc: dc - bonus, traits: [...list(item.system?.traits?.value)], rollOptions: [] });
    if (rolled === "success" || rolled === "criticalSuccess") {
      await endEffect(holder, effect, record, core);
      return `${name}: the last Interact; a new ${titleCase(saveStat)} DC ${dc} save with a +${bonus} circumstance bonus succeeds (${rolled}); it ends`;
    }
    await effect.setFlag(MODULE_ID, "endedBy", { ...step.record, interact: { ...step.record.interact, done: 0 } });
    return `${name}: the last Interact; a new ${titleCase(saveStat)} DC ${dc} save with a +${bonus} circumstance bonus ${rolled ? DEGREE_LABEL[rolled] : "has no result"}; it continues and needs ${record.interact.needed} more Interact actions`;
  } catch (err) {
    console.error(`${MODULE_ID} | #2382: counting an Interact failed:`, err?.message ?? err);
    return null;
  }
}

async function endEffect(holder, effect, record, core) {
  await freeEndedBy(holder.actor, effect);
  if (record.airEffectId) await restoreAir(holder.actor, core.loseAirDeps?.() ?? {});
}

/** The Interact candidates `combatant` can take now: toward its own effect, and (for a "victimOrAdjacent" count) toward an adjacent ally's. */
export function endedByInteractCandidates(combat, combatant, core) {
  const out = [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const allyIds = new Set(list(core.combatantAllies?.(combat, combatant)).map((c) => c.id));
  const holders = [combatant, ...list(combat.combatants).filter((c) => c?.id !== combatant.id && c.actor && c.token && !c.isDefeated && allyIds.has(c.id))];
  for (const holder of holders) {
    const own = holder.id === combatant.id;
    if (!own && nearestSquares(combatant, holder, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) > ADJACENT_FEET) continue; // #4441
    for (const effect of endedByEffects(holder.actor)) {
      const rec = endedByOf(effect);
      if (!rec.interact || (rec.interact.done ?? 0) >= rec.interact.needed) continue;
      if (!own && rec.interact.by !== "victimOrAdjacent") continue;
      out.push({
        type: "endedByInteract", id: `endedByInteract:${effect.id}:${holder.id}`, slug: `interact-${rec.key.split("|")[1]}-${holder.id}`, traits: ["manipulate"], name: own ? `Interact (${rec.sourceAbility})` : `Interact to help ${nameOf(holder)} (${rec.sourceAbility})`,
        cost: 1, effectId: effect.id, holderId: holder.id,
        summary: `Interact toward ending ${rec.sourceAbility}${own ? "" : ` on ${nameOf(holder)}`} (${rec.interact.done ?? 0} of ${rec.interact.needed} done)`,
      });
    }
  }
  return out;
}

/** Executes an Interact candidate: re-resolves the effect now and counts one Interact. */
export async function executeInteract(combat, combatant, candidate, core) {
  const holder = list(combat.combatants).find((c) => c?.id === candidate?.holderId);
  const effect = list(holder?.actor?.itemTypes?.effect).find((e) => e.id === candidate?.effectId);
  if (!holder || !effect) return { performed: false };
  const record = endedByOf(effect);
  const own = holder.id === combatant.id;
  if (!record?.interact || (!own && record.interact.by !== "victimOrAdjacent")) return { performed: false };
  const text = await countInteract(combat, holder, effect, core);
  if (text === null) return { performed: false };
  return { performed: true, tone: "success", text: `${nameOf(combatant)} Interacts${own ? "" : ` for ${nameOf(holder)}`}: ${text}` };
}
