/**
 * #2381: offering and executing a reviewed ongoing-effect ability (the table of npc-ongoing-effects.mjs): Braincloud, Dancer's Curse,
 * Dreadful Prediction, Vanth's Curse, Isolating Words, Hurtful Critique, Wrath of Fate, the stacking Caresses (groups A and B) and the
 * extending emanations Beckoning Call, Worm Trill and Fiddle (group C). Everything is re-read now, and a use that no longer holds returns
 * `{ performed: false }` with nothing spent.
 *
 * Per target: the Will save against the entry's DC through the module's own save path, then the degree's conditions, penalties and
 * immunity through the module's own degree path (`core.applyDegree`, which also tracks a timed condition's expiry), then, for an entry that
 * carries a repeat save, a stacking value, a Vanth-style dying rule or the curse trait, ONE module effect on the target holding the
 * ongoing record (`flags.pf2e-dungeon-crawl.ongoing`, see npc-ongoing-effects.mjs) and, for a curse, #1096's curse record beside it so the
 * existing suppress, counteract and curse card work on it unchanged. The conditions this use created are listed in the curse record's
 * `grantedItemIds`, so lifting the curse takes them back.
 *
 * A repeat application of a stacking entry (the Caresses) raises the stored value through `stackStep` and the condition with it.
 *
 * Group C (an `extend` entry, an emanation around the source): every creature in range that is not an ally and not immune is a target. A
 * creature that still carries this source's record (not run out, its granted conditions still there) is extended instead of hit again: it
 * saves as usual when the entry says `resave` (Beckoning Call, Worm Trill; a pass gives the immunity and leaves the record alone, so a
 * creature that saved is never extended), or gets no new save and is simply extended when it does not (Fiddle: "if the grig continues to
 * Fiddle each round, the creature receives no additional saves"). The extension moves the record, the record effect's duration, the
 * condition-expiry entries this ability made for the target and its penalty effect out by the entry's rounds (`extendStep`). A carrier
 * whose record ran out or whose conditions were swept is replaced by a fresh application, the stale record effect deleted. The emanation is
 * only offered when no ally would be caught in it (the cone's own rule). A creature the text excludes (`excludeTraits`, or `excludeNames` for a
 * kind with no trait, the frost worm) is dropped before that ally check: it neither blocks the use nor is a target; the compulsion, attacked and turn-end rules live in
 * ongoing-schedule.mjs and `ongoingCompulsionOf` (npc-ongoing-effects.mjs).
 *
 * #2388: this file never imports the combat core. `core` (dungeon-combat.mjs ONGOING_CORE): detectableOpponents(combat, combatant),
 * pf2eDistanceFeet(a, b, gridSize, gridFeet), actionItemSlug(item), featGatingTraits(item), isAbilityRecharged(combat, id, slug),
 * setAbilityRecharge(combat, id, slug, formula), getNpcAbilityImmunityUntil(combat, itemId, targetId), isImmuneToAbility(actor, item),
 * rollSave(combatant, target, item, { save, dc, traits, rollOptions }) -> degree name | null, applyDegree(combat, combatant, item, target,
 * degree, { dc }), createEffect(combatant, item, target, rules, seconds, { name, description, flags }), curseApplied(effect, target),
 * computeConePlacements(combat, token, opponents, distanceFeet, allies), combatantAllies(combat, combatant), fromUuid(uuid).
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { ongoingEntryFor, ongoingOf, stackStep, extendStep, OFFERED_GROUPS } from "./npc-ongoing-effects.mjs";
import { farEdgeFeet } from "./troop-far-edge.mjs"; // #4431
import { buildCurseRecord } from "./curse.mjs";
import { inlineDcBonus } from "./inline-dc-bonus.mjs";
import { createCopiesOnEachSegment, troopTokens, segmentViews, segmentLabel } from "./troop-segments.mjs"; // #3479; #4393
import { fanOutByTokenIds, affectedSegmentsOf } from "./troop-area-fanout.mjs"; // #4393
import { fascinatedCardLine, grantsFascinatedEntry } from "./fascinated-ends.mjs"; // #3297

const MODULE_ID = "pf2e-dungeon-crawl";
export const ONGOING_FAMILY = "ongoing";
const NEAREST_TARGETS = 3;
const DEGREE_LABEL = { criticalSuccess: "critically succeeds", success: "succeeds", failure: "fails", criticalFailure: "critically fails" };
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];
const nameOf = (c) => `${segmentLabel(c)}${c?.name ?? c?.actor?.name ?? c?.id ?? "a creature"}`; // #4393: a troop segment view reads "segment i of n: "
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);
const worldNow = (core) => (typeof core.worldTime === "function" ? core.worldTime() : (globalThis.game?.time?.worldTime ?? 0));
const titleCase = (s) => String(s).replace(/(^|-)([a-z])/g, (_m, a, b) => (a ? " " : "") + b.toUpperCase());

/** "for 1 hour", "for 1 minute", "unlimited" ... the duration words the card names. */
export function durationWords(seconds) {
  if (seconds == null) return "unlimited duration";
  for (const [unit, size] of [["day", 86400], ["hour", 3600], ["minute", 60], ["round", 6]]) {
    if (seconds % size === 0) return `${seconds / size} ${unit}${seconds / size === 1 ? "" : "s"}`;
  }
  return `${seconds} seconds`;
}

/** When a repeat save comes: "once per day", "at the end of each of its turns". */
const repeatWords = (repeat) => (repeat.atTurnEnd ? "at the end of each of its turns" : durationWords(repeat.everySeconds).replace(/^1 /, "once per "));


// #2765: what a record with no condition of its own says (Compel Condemned grants none): the compulsion it carries.
const COMPULSION_WORDS = { moveToward: "compelled to move toward the source", attackTarget: "believes a chosen creature is its mortal foe and attacks it" };

/** The effect a degree puts on the target, in words: "Stupefied 2 (1 hour)", "-1 circumstance penalty to attack-roll (1 minute)". `entry` (optional) names
 * the compulsion for a degree that grants nothing else. */
export function describeDegree(degree, entry = null) {
  if (!degree || degree.none) return "no effect";
  const parts = [
    ...degree.conditions.map((c) => `${titleCase(c.slug)}${c.value != null ? ` ${c.value}` : ""} (${durationWords(c.durationSeconds)})`),
    ...degree.penalties.map((p) => `${p.value} ${p.type} penalty to ${p.selectors.join(", ")} (${durationWords(p.durationSeconds)})`),
  ];
  if (!parts.length && degree.recordSeconds !== undefined) parts.push(`${COMPULSION_WORDS[entry?.compulsion?.kind] ?? "the curse"} (${durationWords(degree.recordSeconds)})`);
  return parts.join(", ") || "no effect";
}

/** The ongoing record effect on `actor` for `entry` from `sourceCombatantId`, or null. */
export function carriedRecord(actor, entry, sourceCombatantId) {
  for (const effect of list(actor?.itemTypes?.effect)) {
    const rec = ongoingOf(effect);
    if (rec && rec.key === entry.key && (sourceCombatantId == null || rec.sourceCombatantId === sourceCombatantId)) return { effect, record: rec };
  }
  return null;
}

/** Whether `entry` needs a module effect holding a record (a repeat save, a stacking value, a dying rule, the curse trait or a granted effect). */
const needsRecord = (entry) => Boolean(entry.repeat || entry.stack || entry.dyingRaise || entry.curse || entry.extend || entry.effectUuid);

function usableNow(combat, combatant, item, entry, core) {
  const freq = item.system?.frequency;
  if (entry.frequency?.per === "day" && freq && typeof freq.value === "number" && !(freq.value > 0)) return false;
  return core.isAbilityRecharged(combat, combatant.id, core.actionItemSlug(item));
}

/** Why `target` cannot be chosen now, or null when it can. */
function illegalReason(combat, combatant, item, entry, target, core, now) {
  if (!target?.actor || !target.token || target.isDefeated || target.id === combatant.id) return "gone";
  if (core.getNpcAbilityImmunityUntil(combat, item.id, target.id) > now) return "immune";
  if (core.isImmuneToAbility?.(target.actor, item)) return "immune";
  const traits = new Set(list(target.actor?.traits).length ? list(target.actor.traits) : list(target.actor?.system?.traits?.value));
  if (entry.excludeTraits.some((t) => traits.has(t))) return "excluded";
  // a kind the text excludes that carries no trait of its own ("each non-frost worm creature"): matched on the creature's name
  const named = [target.actor?.name, target.name].filter(Boolean).map((n) => String(n).toLowerCase().replace(/[-_]+/g, " "));
  if ((entry.excludeNames ?? []).some((x) => named.some((n) => n.includes(x)))) return "excluded";
  const carried = entry.extend ? null : carriedRecord(target.actor, entry, combatant.id);
  if (carried) {
    if (!entry.stack) return "carrying";
    if (stackStep(carried.record, "criticalFailure", entry).changed === false) return "capped";
  }
  return null;
}

const carrying = (target, entry, combatant) => Boolean(carriedRecord(target.actor, entry, combatant.id));

const ROUND_SECONDS = 6;
const isDone = (record, now) => typeof record.expiresAt === "number" && now > record.expiresAt;

/** The record `target` still carries from this source for an `extend` entry, or null: not run out, and every condition it granted still there
 * (the sweep may have taken them at the start of the source's turn). */
function liveCarrier(target, entry, sourceId, now) {
  const carried = carriedRecord(target.actor, entry, sourceId);
  if (!carried || isDone(carried.record, now)) return null;
  const present = (carried.record.grants ?? []).every((g) => target.actor?.getCondition?.(g.slug));
  return present ? carried : null;
}

/** Every creature in the entry's emanation around `combatant`, split: `hit` (legal targets, nearest first) and `allies` (legal targets that are
 * the source's allies: the use is not made while any would be caught). */
function emanationReach(combat, combatant, item, entry, core, now) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const allyIds = new Set(list(core.combatantAllies?.(combat, combatant)).map((c) => c.id));
  // #4393: a troop is in the emanation by ANY segment (each segment token measured on its own); `segments` names the in-range ones, so the use saves once per segment
  const segments = {};
  const reached = list(combat.combatants)
    .filter((c) => c?.token && c.actor && c.id !== combatant.id && !c.isDefeated)
    .map((c) => {
      const toks = troopTokens(c);
      const measure = (a, b) => core.pf2eDistanceFeet(a, b, gridSize, gridFeet);
      const within = toks.map((t) => ({ t, d: toks.length > 1 ? farEdgeFeet(measure, combatant.token, t, gridSize) : measure(combatant.token, t) })).filter(({ d }) => d <= entry.shape.rangeFeet); // #4431: a troop segment must be FULLY within the emanation (its far edge)
      if (toks.length > 1 && within.length) segments[c.id] = within.map(({ t }) => t.id);
      return { c, d: toks.length > 1 ? Math.min(...within.map(({ d }) => d), Infinity) : core.pf2eDistanceFeet(combatant.token, c.token, gridSize, gridFeet) };
    })
    .filter(({ d }) => d <= entry.shape.rangeFeet)
    .filter(({ c }) => !illegalReason(combat, combatant, item, entry, c, core, now))
    .sort((a, b) => a.d - b.d || String(a.c.id).localeCompare(String(b.c.id)));
  return { hit: reached.filter(({ c }) => !allyIds.has(c.id)).map(({ c }) => c), allies: reached.filter(({ c }) => allyIds.has(c.id)).map(({ c }) => c), segments };
}

/** The single-target candidates: foes in range, the ones not already carrying the effect first, then the nearest. */
function singleTargets(combat, combatant, item, entry, core) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const now = worldNow(core);
  return core
    .detectableOpponents(combat, combatant)
    .filter((c) => !illegalReason(combat, combatant, item, entry, c, core, now))
    .map((c) => ({ c, d: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) })) // #4441
    .filter(({ d }) => d <= entry.shape.rangeFeet)
    .sort((a, b) => Number(carrying(a.c, entry, combatant)) - Number(carrying(b.c, entry, combatant)) || a.d - b.d || String(a.c.id).localeCompare(String(b.c.id)))
    .map(({ c }) => c);
}

async function conePlacements(combat, combatant, shape, core) {
  const foes = list(core.detectableOpponents(combat, combatant)).filter((c) => c?.token && !c.isDefeated);
  const allies = list(core.combatantAllies?.(combat, combatant)).filter((c) => c?.token && !c.isDefeated);
  return (await core.computeConePlacements(combat, combatant.token, foes, shape.rangeFeet, allies)) ?? [];
}

/**
 * #2764: a line is 5 feet wide (PF2e's area rules) and runs `lengthFeet` from the source's token centre toward each foe in turn; a creature is
 * caught when its token centre lies on it (the same centre test the cone's template shape uses). Pure geometry, no template is made.
 * Returns the placements in the cone's shape: `{ centerType, centerId, affected: [{ id, name }], affectedAllies: [...] }`.
 */
export function linePlacements(source, foes, allies, lengthFeet, gridSize = 100, gridFeet = 5) {
  const LINE_WIDTH_FEET = 5; // PF2e: a line is 5 feet wide
  const perFoot = gridSize / gridFeet;
  const centre = (t) => ({ x: t.x + ((t.width ?? 1) * gridSize) / 2, y: t.y + ((t.height ?? 1) * gridSize) / 2 });
  const o = centre(source.token);
  const lengthPx = lengthFeet * perFoot;
  const halfWidthPx = (LINE_WIDTH_FEET / 2) * perFoot;
  return list(foes).map((aim) => {
    const a = centre(aim.token);
    const len = Math.hypot(a.x - o.x, a.y - o.y) || 1;
    const ux = (a.x - o.x) / len;
    const uy = (a.y - o.y) / len;
    const onLine = (tok) => {
      const p = centre(tok);
      const dx = p.x - o.x;
      const dy = p.y - o.y;
      const along = dx * ux + dy * uy;
      return along >= 0 && along <= lengthPx && Math.abs(dx * uy - dy * ux) <= halfWidthPx + 1e-6;
    };
    // #4393: a troop is caught SEGMENT by SEGMENT (each segment token tested on its own) and the entry names the caught segment tokens, so the breath rolls one save per segment
    // ("make any checks or saves separately for each segment", Troop Defenses); any other creature is tested by its one token and stays the bare { id, name }.
    const caught = (pool) => list(pool).flatMap((c) => {
      const segments = troopTokens(c);
      if (segments.length > 1) {
        const hit = segments.filter(onLine);
        return hit.length ? [{ id: c.id, name: c.name, segmentTokenIds: hit.map((t) => t.id) }] : [];
      }
      return onLine(c.token) ? [{ id: c.id, name: c.name }] : [];
    });
    return { centerType: "opponent", centerId: aim.id, affected: caught(foes), affectedAllies: caught(allies) };
  });
}

/** The areas an entry may use: its `shapes` list (a text that offers a choice), else its own shape when that is an area. */
const areaShapes = (entry) => (entry.shapes ?? [entry.shape]).filter((s) => s.type === "cone" || s.type === "line");

async function shapePlacements(combat, combatant, shape, core) {
  if (shape.type === "cone") return conePlacements(combat, combatant, shape, core);
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const foes = list(core.detectableOpponents(combat, combatant)).filter((c) => c?.token && !c.isDefeated);
  const allies = list(core.combatantAllies?.(combat, combatant)).filter((c) => c?.token && !c.isDefeated);
  return linePlacements(combatant, foes, allies, shape.rangeFeet, gridSize, gridFeet);
}

/** AI tuning, dispatcher to accept: the area that catches the most legal foes (an ally in it rules a placement out): `{ shape, p, hit }` or null. `aimId` restricts the aim
 * (execution); the first listed shape wins a tie. */
async function bestArea(combat, combatant, item, entry, core, now, aimId = null) {
  const byId = new Map(list(combat.combatants).map((c) => [c.id, c]));
  let best = null;
  for (const shape of areaShapes(entry)) {
    const placements = (await shapePlacements(combat, combatant, shape, core))
      .filter((p) => aimId == null || p.centerId === aimId)
      .map((p) => ({ shape, p, hit: (p.affected ?? []).map((o) => byId.get(o.id)).filter((c) => c && !illegalReason(combat, combatant, item, entry, c, core, now)) }))
      .filter(({ p, hit }) => hit.length > 0 && !(p.affectedAllies?.length > 0));
    for (const cand of placements) if (!best || cand.hit.length > best.hit.length) best = cand;
  }
  return best;
}

const effectWords = (entry) => {
  const worst = entry.degrees.criticalFailure.none ? entry.degrees.failure : entry.degrees.failure;
  return describeDegree(worst, entry);
};

function vocabularyEntry(item, entry, core, { targetId, affectedIds, summary }) {
  return {
    itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: ONGOING_FAMILY, cost: entry.cost, traits: core.featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId, affectedIds, summary,
  };
}

/** The npcSelf vocabulary entries `item` offers `combatant`: one per legal target (the nearest few, those not already carrying the effect
 * first) for a single-target text, one at the best ally-free placement for a cone. Never throws. */
export async function ongoingEntries(combat, combatant, item, entry, actionsRemaining, core) {
  try {
    if (!OFFERED_GROUPS.includes(entry.group) || entry.check) return []; // #2765: a check-first text (False Foe) is false-foe.mjs's
    if (entry.cost > actionsRemaining || !usableNow(combat, combatant, item, entry, core)) return [];
    const what = `Will DC ${entry.save.dc}: failure ${effectWords(entry)}`;
    if (entry.shape.type === "single") {
      return singleTargets(combat, combatant, item, entry, core).slice(0, NEAREST_TARGETS).map((foe) =>
        vocabularyEntry(item, entry, core, {
          targetId: foe.id, affectedIds: [foe.id],
          summary: `${item.name} (${entry.cost} action${entry.cost === 1 ? "" : "s"}): ${nameOf(foe)}, ${what}${carrying(foe, entry, combatant) ? " (raises the value it already carries)" : ""}`,
        }));
    }
    if (entry.shape.type === "cone" || entry.shape.type === "line") {
      const best = await bestArea(combat, combatant, item, entry, core, worldNow(core));
      if (!best) return [];
      return [vocabularyEntry(item, entry, core, {
        targetId: best.p.centerId ?? null, affectedIds: best.hit.map((c) => c.id),
        summary: `${item.name} (${entry.cost} actions): ${best.shape.rangeFeet}-foot ${best.shape.type}, ${what} (hits ${best.hit.map(nameOf).join(", ")})`,
      })];
    }
    if (entry.shape.type === "emanation") {
      const { hit, allies } = emanationReach(combat, combatant, item, entry, core, worldNow(core));
      if (!hit.length || allies.length) return [];
      return [vocabularyEntry(item, entry, core, {
        targetId: hit[0].id, affectedIds: hit.map((c) => c.id),
        summary: `${item.name} (${entry.cost} action${entry.cost === 1 ? "" : "s"}): ${entry.shape.rangeFeet}-foot emanation, ${what} (hits ${hit.map(nameOf).join(", ")})`,
      })];
    }
    return [];
  } catch (err) {
    console.warn(`${MODULE_ID} | #2381: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

function buildRecord(entry, combatant, item, outcome, degree, now, dc, grantedIds, round = null) {
  const stackMax = entry.stack?.max ?? entry.dyingRaise?.max ?? null;
  return {
    key: entry.key, sourceAbility: entry.name, sourceCombatantId: combatant.id, sourceActorId: combatant.actor?.id ?? null,
    save: { stat: entry.save.stat, dc },
    grants: degree.conditions.map((c) => ({ slug: c.slug, value: c.value ?? null })),
    expiresAt: typeof degree.recordSeconds === "number" ? now + degree.recordSeconds : null,
    nextSaveAt: entry.repeat?.everySeconds ? now + entry.repeat.everySeconds : null,
    decay: entry.stack ? { everySeconds: entry.stack.decayEverySeconds, nextAt: now + entry.stack.decayEverySeconds } : null,
    maxValue: stackMax, extendRounds: 0,
    immuneUntil: degree.immuneSeconds ? now + degree.immuneSeconds : null,
    // what the schedule needs to roll and end it later: the save's traits, the outcome it was made at, the condition items this use created
    traits: [...list(item.system?.traits?.value)], outcome, grantedItemIds: grantedIds,
    // #2764: a new save at the end of the carrier's own turns (Spray Pollen); a success then grants the entry's immunity, kept on the source's item
    ...(entry.repeat?.atTurnEnd ? { turnEndSave: true, sourceItemId: item.id ?? null, successImmuneSeconds: entry.degrees.success.immuneSeconds ?? null } : {}),
    // #2765: the round it was made in (an extension "on subsequent rounds") and the ability item (the immunity a freeing damage grants is keyed by it)
    ...(entry.compulsion ? { round, itemId: item.id ?? null } : {}),
  };
}

const conditionIds = (actor, degree, before) =>
  degree.conditions.map((c) => actor?.getCondition?.(c.slug)).filter((cond) => cond?.id && !before.has(cond.id)).map((cond) => cond.id);

/** Gives the target the pack effect the entry names (Wrath of Fate's roll-twice toggle); the created id, or null. */
async function grantEffect(combatant, item, target, entry, core) {
  if (!entry.effectUuid) return null;
  try {
    const doc = await core.fromUuid(entry.effectUuid);
    if (typeof doc?.toObject !== "function") return null;
    const source = doc.toObject();
    delete source._id;
    source.system = { ...source.system, context: { origin: { actor: combatant.actor?.uuid ?? null, token: combatant.token?.uuid ?? null, item: item?.uuid ?? null, spellcasting: null, rollOptions: [] }, target: { actor: target.actor?.uuid ?? null, token: target.token?.uuid ?? null }, roll: null } };
    const made = await createCopiesOnEachSegment(target, source); // #3479: every segment of a troop target; `created` is what the own actor now holds, [] when pf2e dropped it
    return made.created[0]?.id ?? null; // [] (nothing) when the own actor dropped it
  } catch (err) {
    console.warn(`${MODULE_ID} | #2381: granting ${entry.name}'s effect failed:`, err?.message ?? err);
    return null;
  }
}

/** The record effect for one hit: the module effect with the ongoing record and, for a curse, #1096's record. Returns the created effect or null. */
async function createRecordEffect(combatant, item, target, entry, degree, record, dc, grantedIds, core) {
  const flags = { [MODULE_ID]: { agentSelfEffect: true, ongoing: record } };
  if (entry.curse) {
    const curse = buildCurseRecord({ sourceAbility: entry.name, actor: combatant.actor, dc, suppressible: entry.curse.suppressible === true });
    curse.grantedItemIds = grantedIds;
    flags[MODULE_ID].curse = curse;
  }
  const words = describeDegree(degree, entry);
  return core.createEffect(combatant, item, target, [], degree.recordSeconds ?? null, {
    name: `${entry.name}${entry.curse ? " (cursed)" : ""}`,
    description: `<p>${entry.name}: ${words}.${entry.repeat ? ` A new Will DC ${dc} save is allowed ${repeatWords(entry.repeat)}.` : ""}</p>`,
    flags,
  });
}

async function writeRecord(effect, record) {
  if (typeof effect?.setFlag === "function") return effect.setFlag(MODULE_ID, "ongoing", record);
  if (typeof effect?.update === "function") return effect.update({ [`flags.${MODULE_ID}.ongoing`]: record });
  return null;
}

const worse = (a, b) => (a === "criticalFailure" || b === "criticalFailure" ? "criticalFailure" : "failure");

/** Whether a reuse now may extend `record`: an entry that extends "on subsequent rounds" (laterRoundsOnly) leaves a record made in this round alone. */
const mayExtend = (combat, entry, record) => !entry.extend.laterRoundsOnly || !Number.isFinite(record.round) || combat.round > record.round;

/** Moves one effect's own duration out by `seconds` (a rounds, seconds or unlimited duration; longer units are left). */
async function extendEffectDuration(effect, seconds) {
  const d = effect?.system?.duration;
  if (!d || typeof d.value !== "number" || d.value < 0 || typeof effect.update !== "function") return;
  if (d.unit === "rounds") await effect.update({ "system.duration.value": d.value + seconds / ROUND_SECONDS });
  else if (d.unit === "seconds") await effect.update({ "system.duration.value": d.value + seconds });
}

/** Extends what `target` carries from `item` by the entry's rounds: the record, its effect, the condition-expiry entries and the penalty effect. */
async function extendCarried(combat, item, entry, target, carried, outcome) {
  const seconds = entry.extend.rounds * ROUND_SECONDS;
  const next = { ...extendStep(carried.record, entry), outcome: worse(carried.record.outcome, outcome) };
  await writeRecord(carried.effect, next);
  await extendEffectDuration(carried.effect, seconds);
  for (const effect of list(target.actor?.itemTypes?.effect)) {
    if (effect !== carried.effect && effect.name === `${item.name} (penalty)` && effect.flags?.[MODULE_ID]?.npcAbilityPenalty) await extendEffectDuration(effect, seconds);
  }
  const entries = combat.getFlag?.(MODULE_ID, "npcAbilityExpiry") ?? [];
  if (list(entries).some((e) => e?.targetId === target.id && e?.source === item.name)) {
    await combat.setFlag(MODULE_ID, "npcAbilityExpiry", list(entries).map((e) => {
      if (e?.targetId !== target.id || e?.source !== item.name) return e;
      const round = e.expiry?.untilRoundTurn;
      return {
        ...e,
        ...(round ? { expiry: { ...e.expiry, untilRoundTurn: { ...round, round: round.round + entry.extend.rounds } } } : {}),
        ...(typeof e.expiresAtWorldTime === "number" ? { expiresAtWorldTime: e.expiresAtWorldTime + seconds } : {}),
      };
    }));
  }
  return next;
}

/** Deletes the record effects `target` still holds from this source for an `extend` entry that are not the live one (run out, or their conditions gone). */
async function dropStaleRecords(target, entry, sourceId, live, now) {
  const stale = list(target.actor?.itemTypes?.effect).filter((effect) => {
    const rec = ongoingOf(effect);
    return rec && rec.key === entry.key && rec.sourceCombatantId === sourceId && effect !== live?.effect;
  });
  if (stale.length && now != null) await target.actor.deleteEmbeddedDocuments?.("Item", stale.map((e) => e.id));
}

/** Resolves `item` against one target. Returns `{ line, notes }`. */
async function resolveTarget(combat, combatant, item, entry, target, core, now, dc, pre = null, recorded = new Set()) {
  const notes = [];
  const traits = [...list(item.system?.traits?.value)];
  // #4393: the carrier state is read BEFORE any segment of this use resolved (`pre`): a record the first segment of a troop made in this very use lands on every segment's actor and must not read as
  // "already affected" to the next segment's save (nor be dropped as a stale one).
  const live = pre ? pre.live : entry.extend ? liveCarrier(target, entry, combatant.id, now) : null;
  if (!pre && entry.extend) await dropStaleRecords(target, entry, combatant.id, live, now);
  // Fiddle: a creature still fiddled at gets no new save, only the extension.
  if (live && !entry.extend.resave) {
    if (!mayExtend(combat, entry, live.record)) return { line: `${nameOf(target)}: still affected (not extended: it was affected this round)`, notes };
    await extendCarried(combat, item, entry, target, live, live.record.outcome);
    return { line: `${nameOf(target)}: still affected, no new save (extended by ${durationWords(entry.extend.rounds * ROUND_SECONDS)})`, notes };
  }
  const outcome = await core.rollSave(combatant, target, item, { save: entry.save.stat, dc, traits, rollOptions: [] });
  if (!DEGREES.includes(outcome)) return { line: `${nameOf(target)}: no save result`, notes: [`${nameOf(target)}: no save result; resolve ${item.name} by hand`] };
  const degree = entry.degrees[outcome];
  const carried = pre ? pre.carried : carriedRecord(target.actor, entry, combatant.id);
  const label = `${nameOf(target)} ${DEGREE_LABEL[outcome]} the Will DC ${dc} save`;

  // Beckoning Call, Worm Trill: a creature already affected that fails again is extended, not hit again.
  if (live && (outcome === "failure" || outcome === "criticalFailure")) {
    if (!mayExtend(combat, entry, live.record)) return { line: `${label} (still affected, not extended: it was affected this round)`, notes };
    await extendCarried(combat, item, entry, target, live, outcome);
    return { line: `${label} (extended by ${durationWords(entry.extend.rounds * ROUND_SECONDS)})`, notes };
  }

  // A further failure raises a stacking value it already carries.
  if (carried && entry.stack) {
    const step = stackStep(carried.record, outcome, entry);
    if (!step.changed) return { line: `${label} (${degree.none ? "no effect" : `already at ${step.value}`})`, notes };
    const slug = carried.record.grants[0].slug;
    const result = await core.applyDegree(combat, combatant, item, target, { none: false, conditions: [{ slug, value: step.value, durationSeconds: null }], penalties: [], immuneSeconds: null }, { dc });
    await writeRecord(carried.effect, { ...carried.record, grants: [{ slug, value: step.value }] });
    return { line: `${label} (${titleCase(slug)} rises to ${step.value}, maximum ${entry.stack.max}; ${result})`, notes };
  }

  const before = new Set(list(target.actor?.itemTypes?.condition).map((c) => c.id));
  const applied = await core.applyDegree(combat, combatant, item, target, degree, { dc });
  let tail = "";
  if (!degree.none && needsRecord(entry) && degree.recordSeconds !== undefined && !recorded.has(target.id)) {
    recorded.add(target.id); // #4393: ONE record (and one granted effect) per troop: it is copied onto every segment
    const grantedIds = conditionIds(target.actor, degree, before);
    const granted = await grantEffect(combatant, item, target, entry, core);
    if (granted) grantedIds.push(granted);
    const record = buildRecord(entry, combatant, item, outcome, degree, now, dc, grantedIds, combat.round ?? null);
    const effect = await createRecordEffect(combatant, item, target, entry, degree, record, dc, grantedIds, core);
    if (effect && entry.curse) {
      try {
        await core.curseApplied?.(effect, target);
      } catch (err) {
        console.error(`${MODULE_ID} | #2381: the curse card for ${entry.name} failed:`, err?.message ?? err);
      }
    }
    if (!effect) notes.push(`${nameOf(target)}: the ${entry.name} record could not be created; track it by hand`);
    if (entry.repeat) tail = `; a new save ${repeatWords(entry.repeat)}`;
  }
  return { line: `${label} (${degree.none ? "no effect" : describeDegree(degree, entry)}${degree.immuneSeconds ? `; immune for ${durationWords(degree.immuneSeconds)}` : ""}${tail}; ${applied})`, notes };
}

/** Runs `item` against `candidate`'s target (a cone against every foe in it). Returns `{ performed, text?, gmNote?, tone? }`. */
export async function executeOngoing(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  const entry = ongoingEntryFor(item);
  if (!entry || !OFFERED_GROUPS.includes(entry.group) || entry.check || entry.cost > (candidate?.cost ?? entry.cost)) return noop;
  if (!usableNow(combat, combatant, item, entry, core)) return noop;
  const now = worldNow(core);
  const byId = new Map(list(combat.combatants).map((c) => [c.id, c]));
  let targets;
  let segmentIds = null; // #4393: { combatant id: [caught segment token ids] } for an area
  if (entry.shape.type === "cone" || entry.shape.type === "line") {
    const aim = byId.get(candidate?.targetId);
    if (!aim || aim.isDefeated) return noop;
    const placement = (await bestArea(combat, combatant, item, entry, core, now, aim.id))?.p;
    targets = [...(placement?.affected ?? []), ...(placement?.affectedAllies ?? [])].map((o) => byId.get(o.id)).filter(Boolean);
    segmentIds = affectedSegmentsOf([...(placement?.affected ?? []), ...(placement?.affectedAllies ?? [])]).affectedSegments ?? null; // #4393
  } else if (entry.shape.type === "emanation") {
    const { hit, allies, segments } = emanationReach(combat, combatant, item, entry, core, now);
    if (allies.length) return noop;
    targets = hit;
    segmentIds = segments; // #4393
  } else {
    targets = [byId.get(candidate?.targetId)].filter(Boolean);
  }
  targets = targets.filter((t) => !illegalReason(combat, combatant, item, entry, t, core, now));
  targets = fanOutByTokenIds(targets, segmentIds, segmentViews); // #4393: one entry per caught segment of a troop, each with its own save
  if (entry.shape.type === "single") {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridFeet = combat.scene?.grid?.distance ?? 5;
    targets = targets.filter((t) => nearestSquares(combatant, t, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) <= entry.shape.rangeFeet); // #4441
  }
  if (!targets.length) return noop;

  // Spend the use: a counted frequency, a once-per-round or recharging ability.
  const uses = item.system?.frequency?.value;
  if (entry.frequency?.per === "day" && typeof uses === "number") await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
  const recharge = entry.rechargeFormula ?? (entry.frequency?.per === "round" ? "1" : null);
  if (recharge) await core.setAbilityRecharge(combat, combatant.id, core.actionItemSlug(item), recharge);
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2381: posting ${item.name} failed:`, err?.message ?? err);
  }

  const dc = entry.save.dc + inlineDcBonus(combatant.actor, core.actionItemSlug(item));
  const lines = [];
  const notes = [];
  const pre = new Map();
  if (targets.some((t) => t.segmentTokenId != null)) { // #4393: read each segment's carrier state before any of them resolves (see resolveTarget)
    for (const t of targets) {
      const live = entry.extend ? liveCarrier(t, entry, combatant.id, now) : null;
      if (entry.extend) await dropStaleRecords(t, entry, combatant.id, live, now);
      pre.set(t, { live, carried: carriedRecord(t.actor, entry, combatant.id) });
    }
  }
  const recorded = new Set();
  for (const target of targets) {
    try {
      const r = await resolveTarget(combat, combatant, item, entry, target, core, now, dc, pre.get(target) ?? null, recorded);
      lines.push(r.line);
      notes.push(...r.notes);
    } catch (err) {
      console.error(`${MODULE_ID} | #2381: ${item.name} against ${nameOf(target)} failed:`, err?.message ?? err);
      notes.push(`${nameOf(target)}: ${item.name} failed (${err?.message ?? err}); resolve it by hand`);
    }
  }
  // #2765: "extends the duration by 1 round for all affected creatures": a single-target use that extends also extends everyone else this source still affects.
  if (entry.extend && entry.shape.type === "single") {
    for (const other of list(combat.combatants)) {
      if (!other?.actor || other.id === combatant.id || targets.includes(other)) continue;
      try {
        const live = liveCarrier(other, entry, combatant.id, now);
        if (!live || !mayExtend(combat, entry, live.record)) continue;
        await extendCarried(combat, item, entry, other, live, live.record.outcome);
        lines.push(`${nameOf(other)}: extended by ${durationWords(entry.extend.rounds * ROUND_SECONDS)}`);
      } catch (err) {
        console.error(`${MODULE_ID} | #2765: extending ${item.name} for ${nameOf(other)} failed:`, err?.message ?? err);
        notes.push(`${nameOf(other)}: extending ${item.name} failed (${err?.message ?? err}); extend it by hand`);
      }
    }
  }
  notes.push(...entry.gmNotes);
  if (grantsFascinatedEntry(entry)) notes.push(fascinatedCardLine); // #3297: what ends the Fascinated this may apply
  return { performed: true, tone: "success", text: `${item.name}: ${lines.join("; ")}`, gmNote: notes.join("\n") };
}
