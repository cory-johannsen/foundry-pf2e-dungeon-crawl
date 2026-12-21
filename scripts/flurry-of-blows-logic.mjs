/**
 * #1718: pure decision logic for the player/AI Flurry of Blows automation
 * (Monk flourish, 1 action: "Make two unarmed Strikes. If both hit the same
 * creature, combine their damage for the purpose of resistances and
 * weaknesses. Apply your multiple attack penalty normally."). No Foundry
 * globals; the Foundry I/O lives in flurry-of-blows.mjs.
 */
import {
  mapVariantIndex, logHasMessage,
} from "./defensive-advance-logic.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495

export const FLURRY_SLUG = "flurry-of-blows";

const REACH_EPSILON = 1e-6;
const PHYSICAL = new Set(["bludgeoning", "piercing", "slashing"]);

/** True for the Flurry of Blows feat's own chat card (not a roll it made). */
export function isFlurryMessage(message) {
  const pf2e = message?.flags?.pf2e;
  if (!pf2e || pf2e.context) return false;
  if (pf2e.origin?.type !== "feat" && pf2e.origin?.type !== "action") return false;
  const options = pf2e.origin.rollOptions;
  return Array.isArray(options) && options.includes(`origin:item:slug:${FLURRY_SLUG}`);
}

/**
 * #1720: the targeted tokens a Flurry Strike may aim at: hostile to the Monk
 * (`isHostile(combatant)`), in the combat, not defeated, not the Monk's own
 * token. Other targeted tokens are ignored. `targets` is the user's
 * UserTargets (a Set of Token objects) or an Array; set order is kept.
 * Returns `[{ token, combatant }]`.
 */
export function eligibleFlurryTargets({ targets, actorTokenId, combat, isHostile }) {
  const out = [];
  for (const token of [...(targets ?? [])]) {
    const tokenId = token?.document?.id ?? token?.id;
    if (!tokenId || tokenId === actorTokenId) continue;
    const combatant = combatantForTokenId(combat, tokenId); // #3495
    if (!combatant || combatant.isDefeated || !isHostile?.(combatant)) continue;
    out.push({ token, combatant });
  }
  return out;
}

/**
 * #1720: the two nearest eligible targets, nearest first (ties keep set
 * order); with one entry both Strikes default to it.
 */
export function defaultFlurryPicks(eligible, distanceOf) {
  const sorted = (eligible ?? [])
    .map((entry, i) => ({ entry, i, d: Number(distanceOf(entry)) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map((x) => x.entry);
  return { first: sorted[0] ?? null, second: sorted[1] ?? sorted[0] ?? null };
}

/**
 * #1720: groups the Strikes' hits by creature, in Strike order (the first
 * Strike's creature first). `strikes` is `[{ combatantId, hit | null }]`;
 * a miss (null hit) contributes nothing.
 */
export function groupHitsByTarget(strikes) {
  const groups = new Map();
  for (const { combatantId, hit } of strikes ?? []) {
    if (!hit) continue;
    if (!groups.has(combatantId)) groups.set(combatantId, { combatantId, hits: [] });
    groups.get(combatantId).hits.push(hit);
  }
  return [...groups.values()];
}

/** An unarmed melee Strike: a weapon of category "unarmed", or (#2272) an NPC's melee attack item with the `unarmed` trait (a `melee`
 * item has no weapon category in pf2e 8.7.2: Irabel's Fist is `type: "melee"` with the traits agile, finesse, magical, nonlethal, unarmed). */
export function isUnarmedMeleeStrike(action) {
  const item = action?.item;
  if (item?.isMelee === false) return false;
  return item?.system?.category === "unarmed" || (item?.type === "melee" && (item.system?.traits?.value ?? []).includes("unarmed"));
}

/** The ready unarmed melee Strike with the best modifier that reaches the target. */
export function pickUnarmedStrike(actions, distanceSquares, { reachOf, isUnarmedMelee = isUnarmedMeleeStrike }) {
  const usable = (actions ?? []).filter(
    (a) =>
      a?.type === "strike" &&
      a.ready !== false &&
      isUnarmedMelee(a) &&
      distanceSquares <= reachOf(a) + REACH_EPSILON,
  );
  usable.sort((a, b) => (b.totalModifier ?? 0) - (a.totalModifier ?? 0));
  return usable[0] ?? null;
}

/** MAP variant indices of the two Strikes: the current step and the next one. */
export function flurryVariants(log) {
  const first = mapVariantIndex(log);
  return [first, first + 1];
}

/**
 * Whether the combatant already used a flourish this turn. The tracker log
 * records only message ids, so the caller says which ids are flourish cards;
 * `excludeMsgId` is the card being processed now.
 */
export function flourishAlreadyUsed(log, { excludeMsgId = null, isFlourish } = {}) {
  return (log ?? []).some((e) => e?.msgId && e.msgId !== excludeMsgId && !!isFlourish?.(e.msgId));
}

export { logHasMessage };

// --- combined damage -------------------------------------------------------

const groupKey = (i) => `${i.persistent ? "p" : "n"}:${i.type}`;

/**
 * Merges the damage instances of both hits into ONE instance per damage type
 * (persistent damage kept apart), so resistances and weaknesses apply once to
 * the sum. Each instance is `{ type, total, precision?, splash?, persistent? }`.
 */
export function combineHits(hits) {
  const groups = new Map();
  for (const hit of hits ?? []) {
    for (const inst of hit ?? []) {
      const key = groupKey(inst);
      const acc = groups.get(key) ?? { type: inst.type, total: 0, precision: 0, splash: 0, persistent: !!inst.persistent };
      acc.total += Number(inst.total) || 0;
      acc.precision += Number(inst.precision) || 0;
      acc.splash += Number(inst.splash) || 0;
      groups.set(key, acc);
    }
  }
  return [...groups.values()];
}

/**
 * #2276 (Paired Shots): "You add any precision damage, only once, to the attack of your choice." For every hit except
 * `chosenIndex`, each damage instance's `precision` is taken out of its `total` and zeroed, so the sum `combineHits` makes
 * carries one hit's precision. The chosen hit is untouched (a critical roll's precision is already doubled in its own
 * instance). `hits` are arrays of `combineHits` instances; the input is not mutated. Pure.
 */
export function keepPrecisionOnce(hits, chosenIndex) {
  return (hits ?? []).map((hit, i) => {
    if (i === chosenIndex) return hit;
    return (hit ?? []).map((inst) => {
      const precision = Number(inst.precision) || 0;
      if (!precision) return inst;
      return { ...inst, total: Math.max(0, (Number(inst.total) || 0) - precision), precision: 0 };
    });
  });
}

/**
 * #2276: which of two hits carries the precision damage. `outcomes` are the hits' degrees of success in Strike order: the
 * critical hit when exactly one is a critical success (its precision is doubled), the first critical hit when both are, else
 * the first Strike.
 */
export function choosePrecisionHit(outcomes) {
  const list = outcomes ?? [];
  const crit = list.findIndex((o) => o === "criticalSuccess");
  return crit === -1 ? 0 : crit;
}

/** The PF2e damage formula for combined instances: one pool term per type. */
export function damageFormulaFor(combined) {
  const terms = combined.map((i) => {
    if (i.persistent) return `${i.total}[persistent,${i.type}]`;
    const extras = [];
    if (i.precision) extras.push(`${i.precision}[precision]`);
    if (i.splash) extras.push(`${i.splash}[splash]`);
    const main = i.total - (i.precision || 0) - (i.splash || 0);
    return extras.length ? `(${[main, ...extras].join(" + ")})[${i.type}]` : `${main}[${i.type}]`;
  });
  return `{${terms.join(", ")}}`;
}

/**
 * A damage roll's instances as plain `combineHits` inputs. With `critImmune`
 * the roll's own critical-immune total is used (a target immune to critical
 * hits takes no doubling).
 */
export function damageInstancesOf(roll, { critImmune = false } = {}) {
  return (roll?.instances ?? []).map((i) => ({
    type: i.type,
    total: critImmune && typeof i.critImmuneTotal === "number" ? i.critImmuneTotal : i.total,
    precision: i.componentTotal?.("precision") ?? 0,
    splash: i.componentTotal?.("splash") ?? 0,
    persistent: !!i.persistent,
  }));
}

/**
 * Whether a first hit's damage alone is certain to defeat the target. Only
 * ever true for a target with no resistances or immunities (they could shave
 * the damage), so a wrong "yes" can never skip a Strike the target survives.
 */
export function wouldDefeatTarget(targetActor, roll) {
  const attrs = targetActor?.attributes;
  const hp = attrs?.hp;
  if (!hp || (attrs.resistances?.length ?? 0) > 0 || (attrs.immunities?.length ?? 0) > 0) return false;
  return Number(roll?.total) >= (Number(hp.value) || 0) + (Number(hp.temp) || 0);
}

/**
 * #1754: whether the damage already held (all `rolls` so far) is certain to
 * defeat the target; like wouldDefeatTarget it is false with resistances or
 * immunities.
 */
export function wouldDefeatHeld(targetActor, rolls) {
  const attrs = targetActor?.attributes;
  const hp = attrs?.hp;
  if (!hp || (attrs.resistances?.length ?? 0) > 0 || (attrs.immunities?.length ?? 0) > 0) return false;
  const list = rolls ?? [];
  if (!list.length) return false;
  const total = list.reduce((sum, r) => sum + (Number(r?.total) || 0), 0);
  return total >= (Number(hp.value) || 0) + (Number(hp.temp) || 0);
}

/**
 * The single DamageRoll that stands for both hits: one instance per damage
 * type (see the mechanism note in flurry-of-blows.mjs). `DamageRoll` is the
 * system's class (CONFIG.Dice.rolls). One hit is returned as it is. `precisionIndex` (#2276) keeps only that hit's
 * precision damage.
 */
export async function buildCombinedDamageRoll(hits, { DamageRoll, targetActor, userId, precisionIndex }) {
  if (hits.length === 1) return hits[0].roll;
  const critImmune = !!targetActor?.attributes?.immunities?.some?.((i) => i.type === "critical-hits");
  const instances = hits.map((h) => damageInstancesOf(h.roll, { critImmune }));
  // #2276: Paired Shots adds precision damage only once, to the hit at `precisionIndex`; Flurry passes none.
  const formula = damageFormulaFor(combineHits(precisionIndex === undefined ? instances : keepPrecisionOnce(instances, precisionIndex)));
  return new DamageRoll(formula, {}, {
    rollerId: userId,
    degreeOfSuccess: 2,
    bypass: hits[0].roll.options?.bypass,
    showBreakdown: hits[0].roll.options?.showBreakdown,
  }).evaluate();
}

const covers = (ruleType, damageType) =>
  ruleType === damageType || (ruleType === "physical" && PHYSICAL.has(damageType)) || ruleType === "all-damage";

/**
 * Reference model of PF2e's own IWR step (the live path lets the system do
 * this): per combined instance, add the highest applicable weakness, then
 * subtract the highest applicable resistance once.
 */
export function applyResistancesOnce(combined, { resistances = [], weaknesses = [] } = {}) {
  let sum = 0;
  for (const inst of combined) {
    if (inst.persistent) continue;
    const best = (rules) => rules.filter((r) => covers(r.type, inst.type)).reduce((m, r) => Math.max(m, r.value), 0);
    sum += Math.max(0, inst.total + best(weaknesses) - best(resistances));
  }
  return sum;
}
