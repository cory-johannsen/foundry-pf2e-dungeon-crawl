/**
 * #1754: pure decision logic for Triangle Shot (Monk 18, 2 actions, concentrate,
 * fortune, monk): "Make three ranged Strikes against a single target with the
 * required weapon, each using your current multiple attack penalty, and you take
 * an additional -2 penalty. This counts as two attacks ... you combine the
 * attacks' damage ... Your Stunning Blows benefit applies ... If all three
 * Strikes hit, the target takes 3d6 persistent bleed damage."
 *
 * Shared by the player's card driver (triangle-shot.mjs) and the AI Monk's
 * executor (combat-three-ranged-strikes.mjs). No Foundry globals.
 */
import { rollForActor } from "./roll-for-actor.mjs"; // #2863
import { mapVariantIndex } from "./defensive-advance-logic.mjs";
import { wouldDefeatHeld } from "./flurry-of-blows-logic.mjs";

export const TRIANGLE_SHOT_SLUG = "triangle-shot";
/** The feat's own toggleable RollOption; its FlatModifier is -2 on `ranged-attack-roll` while it is on. */
export const TRIANGLE_SHOT_OPTION = "triangle-shot";
/** The stance effect has no `system.slug` in the pack; the live slug is sluggify("Stance: Monastic Archer Stance"). */
export const STANCE_SLUG = "stance-monastic-archer-stance";
const STANCE_NAME = "stance: monastic archer stance";

const REACH_EPSILON = 1e-6;
const HIT = new Set(["success", "criticalSuccess"]);

export { wouldDefeatHeld };

/** True for the Triangle Shot feat's own chat card (not a roll it made). */
export function isTriangleShotMessage(message) {
  const pf2e = message?.flags?.pf2e;
  if (!pf2e || pf2e.context) return false;
  if (pf2e.origin?.type !== "feat") return false;
  const options = pf2e.origin.rollOptions;
  return Array.isArray(options) && options.includes(`origin:item:slug:${TRIANGLE_SHOT_SLUG}`);
}

/** Whether the actor has the Monastic Archer Stance effect (any iterable of effect items). */
export function inMonasticArcherStance(actor) {
  const effects = actor?.itemTypes?.effect;
  if (!effects || typeof effects[Symbol.iterator] !== "function") return false;
  for (const e of effects) {
    if (e?.slug === STANCE_SLUG) return true;
    if (!e?.slug && String(e?.name ?? "").trim().toLowerCase() === STANCE_NAME) return true;
  }
  return false;
}

/** Whether the actor owns the Triangle Shot feat (items: an Array or an EmbeddedCollection; slug null falls back to the name). */
export function hasTriangleShot(actor) {
  const items = actor?.items;
  if (!items) return false;
  const list = Array.isArray(items) ? items : Array.isArray(items.contents) ? items.contents : [...items];
  return list.some((i) => i?.type === "feat" && (i.slug ?? String(i.name ?? "").trim().toLowerCase().replace(/\s+/g, "-")) === TRIANGLE_SHOT_SLUG);
}

/** A ranged weapon Strike whose item is in the bow group. */
export function isBowStrike(action) {
  const item = action?.item;
  return action?.type === "strike" && !!item && item.isRanged === true && item.system?.group === "bow";
}

/** The ready bow Strike with the best modifier that reaches the target, or null. */
export function pickBowStrike(actions, distanceSquares, { reachOf }) {
  const usable = (actions ?? []).filter(
    (a) => a?.ready !== false && isBowStrike(a) && distanceSquares <= reachOf(a) + REACH_EPSILON,
  );
  usable.sort((a, b) => (b.totalModifier ?? 0) - (a.totalModifier ?? 0));
  return usable[0] ?? null;
}

/** The MAP variant index all three Strikes use: the current step (the feat does not escalate it). */
export function triangleShotVariant(log) {
  return mapVariantIndex(log);
}

/** Three outcomes, each a hit. */
export function allThreeHit(outcomes) {
  return Array.isArray(outcomes) && outcomes.length === 3 && outcomes.every((o) => HIT.has(o));
}

/**
 * The rider: 3d6 persistent bleed. A critical hit does not double it (the
 * persistent roll is applied as a plain success), whatever the outcomes were.
 */
export function bleedCondition() {
  return { slug: "persistent-damage", damageType: "bleed", formula: "3d6", doubledOnCritical: false };
}

/** The DamageRoll formula of the bleed rider (the system builds the persistent-damage condition from it). */
export const BLEED_DAMAGE_FORMULA = "(3d6)[persistent,bleed]";

/** Stunning Blows fires when any Strike hit and damage got through (as for Flurry). */
export function stunTriggers(outcomes, appliedDamage) {
  return (outcomes ?? []).some((o) => HIT.has(o)) && Number(appliedDamage) > 0;
}

/** Whether the target can still take the bleed: not defeated and above 0 hit points (unreadable hit points do not block). */
export function isStanding(target) {
  if (!target || target.isDefeated) return false;
  const hp = target.actor?.system?.attributes?.hp?.value;
  return !(typeof hp === "number" && hp <= 0);
}

/**
 * Rolls 3d6 persistent bleed (`DamageRoll` is the system's class, CONFIG.Dice.rolls)
 * and applies it as a plain success: pf2e builds the persistent-damage condition from
 * the roll's persistent instance, and `criticalHit` only for degree 3, so a critical
 * never doubles it. Must run where the target can be updated (GM client). Resolves
 * whether it was applied.
 */
export async function applyBleedWith(target, DamageRoll, rollerActor = null) {
  if (!isStanding(target)) return false;
  const roll = await rollForActor(rollerActor, new DamageRoll(BLEED_DAMAGE_FORMULA)); // #2863: the Monk's own dice when they opted in
  await target.actor.applyDamage({ damage: roll, token: target.token, outcome: "success" }); // dmg-reaction: counter a bleed rider of a Strike
  return true;
}
