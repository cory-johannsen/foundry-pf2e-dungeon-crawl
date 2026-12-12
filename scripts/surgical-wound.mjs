/**
 * #1763: pure helpers for Surgical Rend's wound (Interlocutor). A wounded
 * creature takes an extra 1d6 precision damage from every Strike until it is
 * restored to maximum Hit Points. No Foundry globals here; the hooks that use
 * these live in dungeon-combat.mjs.
 */

/**
 * The target token id, outcome and damage types of a PF2e damage-roll chat
 * message, or null when it is not a damage card or names no target token.
 */
export function parseDamageCard(message) {
  const context = message?.flags?.pf2e?.context;
  if (context?.type !== "damage-roll") return null;
  const tokenUuid = context.target?.token;
  if (typeof tokenUuid !== "string" || !tokenUuid) return null;
  const targetTokenId = tokenUuid.split(".").pop();
  const roll = message.rolls?.[0];
  const types = [];
  const instances = Array.isArray(roll?.instances) ? roll.instances : [];
  for (const i of instances) if (typeof i?.type === "string" && !types.includes(i.type)) types.push(i.type);
  if (!types.length) {
    const base = roll?.options?.damage?.damage?.base;
    if (Array.isArray(base)) {
      for (const b of base) if (typeof b?.damageType === "string" && !types.includes(b.damageType)) types.push(b.damageType);
    }
  }
  return { targetTokenId, outcome: context.outcome ?? null, damageTypes: types };
}

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * Surgical Rend's "living creature with organs and muscle" (#1763): not undead,
 * not a construct, and not an ooze, plant, fungus, elemental or incorporeal
 * creature. FLAGGED FOR OWNER REVIEW: the rules text names no list; this is
 * the reviewed reading of it.
 */
export const SURGICAL_WOUND_EXCLUDED_TRAITS = Object.freeze(["undead", "construct", "ooze", "plant", "fungus", "elemental", "incorporeal"]);

function traitSet(actor) {
  const live = actor?.traits;
  const fromLive = live && typeof live[Symbol.iterator] === "function" ? [...live] : [];
  const stored = Array.isArray(actor?.system?.traits?.value) ? actor.system.traits.value : [];
  return new Set([...fromLive, ...stored].map((t) => String(t).toLowerCase()));
}

/** True when `actor` is a living creature none of whose traits is in `excludedTraits`. */
export function hasOrgansAndMuscle(actor, excludedTraits = SURGICAL_WOUND_EXCLUDED_TRAITS) {
  if (!actor) return false;
  const mode = actor.modeOfBeing;
  if (typeof mode === "string" && mode !== "living") return false;
  const traits = traitSet(actor);
  return !excludedTraits.some((t) => traits.has(t));
}

/** The wound stays until the creature is restored to its maximum Hit Points. */
export function woundShouldRemain(hp) {
  if (!Number.isFinite(hp?.value) || !Number.isFinite(hp?.max)) return true;
  return hp.value < hp.max;
}

/** The wound effects on `actor` (flagged `surgicalWound`). */
export function woundEffects(actor) {
  const items = Array.from(actor?.items ?? []);
  return items.filter((i) => i?.flags?.[MODULE_ID]?.surgicalWound);
}

/** Deletes `actor`'s wound effects once its HP is at maximum. Returns how many were removed. */
export async function removeHealedWounds(actor) {
  if (woundShouldRemain(actor?.system?.attributes?.hp)) return 0;
  const ids = woundEffects(actor).map((e) => e.id).filter(Boolean);
  if (!ids.length) return 0;
  await actor.deleteEmbeddedDocuments("Item", ids);
  return ids.length;
}

/**
 * The extra damage a Strike deals to a wounded target (#1763): 1d6 precision
 * (2d6 on a critical hit) of the card's first damage type, or null when the
 * card is not a hit, the target is not wounded, or it has no HP left.
 * `card` is `parseDamageCard`'s result.
 */
export function woundFollowUp(card, targetActor) {
  if (!card || !targetActor) return null;
  if (card.outcome !== "success" && card.outcome !== "criticalSuccess") return null;
  if (!woundEffects(targetActor).length) return null;
  const hp = targetActor.system?.attributes?.hp;
  if (Number.isFinite(hp?.value) && hp.value <= 0) return null;
  return { formula: card.outcome === "criticalSuccess" ? "2d6" : "1d6", damageType: card.damageTypes?.[0] ?? null };
}

/** The PF2e damage formula of a `woundFollowUp` result. */
export function precisionFormula({ formula, damageType }) {
  return damageType ? `(${formula}[precision])[${damageType}]` : `${formula}[precision]`;
}

const WOUND_PREDICATE = "target:effect:surgical-rend";

function predicateMentions(node, needle) {
  if (typeof node === "string") return node === needle;
  if (Array.isArray(node)) return node.some((n) => predicateMentions(n, needle));
  if (node && typeof node === "object") return Object.values(node).some((n) => predicateMentions(n, needle));
  return false;
}

/**
 * #2049: true when `actor` owns a DamageDice rule predicated on the wound's
 * effect (the Stolen Fate Voricose's own +1d6). Its Strike roll already carries
 * the die, so the module's follow-up must not add a second one. False for a
 * missing actor or malformed rules.
 */
export function attackerAddsWoundDie(actor) {
  const items = Array.from(actor?.items ?? []);
  return items.some((item) => {
    const rules = item?.system?.rules;
    return Array.isArray(rules) && rules.some((r) => r?.key === "DamageDice" && predicateMentions(r.predicate, WOUND_PREDICATE));
  });
}

/**
 * #2049: true when this damage card's own roll already carries the wound die: the attacker owns the rule AND the
 * card's roll options include the rule's predicate (pf2e only sets `target:` options for a roll built with a target,
 * and an AI-rolled Strike's damage has none, so the rule never fires there). The card is the single source of truth:
 * the rule fired iff its option is on the card, so exactly one die lands whichever path rolled it.
 */
export function cardHasWoundDie(message, attackerActor) {
  const options = message?.flags?.pf2e?.context?.options;
  return Array.isArray(options) && options.includes(WOUND_PREDICATE) && attackerAddsWoundDie(attackerActor);
}

/** #2049: the roll option executeRend puts on its damage roll; a card carrying it is Rend's, not a Strike's. */
export const REND_ROLL_OPTION = "pf2edc:rend";

/** Live (attacker actor id, target token id) pairs whose next damage card is Rend's: a belt-and-braces mark beside the roll option. */
const rendMarks = new Set();

/** Marks the attacker/target pair as mid-Rend; returns the function that releases the mark. */
export function markRendDamage(attackerActorId, targetTokenId) {
  const key = `${attackerActorId}|${targetTokenId}`;
  rendMarks.add(key);
  return () => rendMarks.delete(key);
}

/** True when `message` is a Rend damage card: it carries the Rend roll option or matches a live mark. */
export function isRendCard(message) {
  const pf2e = message?.flags?.pf2e;
  if (pf2e?.context?.options?.includes?.(REND_ROLL_OPTION)) return true;
  if (!rendMarks.size) return false;
  const originId = typeof pf2e?.origin?.actor === "string" ? pf2e.origin.actor.split(".").pop() : null;
  const attackerId = originId ?? pf2e?.context?.actor ?? message?.speaker?.actor ?? null;
  const tokenUuid = pf2e?.context?.target?.token;
  const tokenId = typeof tokenUuid === "string" ? tokenUuid.split(".").pop() : null;
  return !!attackerId && !!tokenId && rendMarks.has(`${attackerId}|${tokenId}`);
}
