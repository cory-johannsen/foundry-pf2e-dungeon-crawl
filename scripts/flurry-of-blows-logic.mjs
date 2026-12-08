/**
 * #1718: pure decision logic for the player/AI Flurry of Blows automation
 * (Monk flourish, 1 action: "Make two unarmed Strikes. If both hit the same
 * creature, combine their damage for the purpose of resistances and
 * weaknesses. Apply your multiple attack penalty normally."). No Foundry
 * globals; the Foundry I/O lives in flurry-of-blows.mjs.
 */
import {
  resolveTargetToken, mapVariantIndex, logHasMessage,
} from "./defensive-advance-logic.mjs";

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
 * Exactly one targeted token that is hostile, in the combat, not defeated and
 * not the acting token; otherwise the reason it isn't.
 */
export function validateFlurryTarget({ targets, actorTokenId, combat, hostile }) {
  const resolved = resolveTargetToken(targets);
  if (!resolved.ok) return { ok: false, reason: resolved.reason === "many" ? "multiple" : "none" };
  const token = resolved.token;
  const tokenId = token.document?.id ?? token.id;
  if (tokenId === actorTokenId) return { ok: false, reason: "self" };
  const target = combat?.combatants?.find?.((c) => c.tokenId === tokenId);
  if (!target) return { ok: false, reason: "notInCombat" };
  if (target.isDefeated) return { ok: false, reason: "defeated" };
  if (!hostile) return { ok: false, reason: "notHostile" };
  return { ok: true, token, combatant: target };
}

/** An unarmed (category "unarmed") melee weapon Strike. */
export function isUnarmedMeleeStrike(action) {
  const item = action?.item;
  return item?.system?.category === "unarmed" && item.isMelee !== false;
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
