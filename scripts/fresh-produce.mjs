/**
 * #2170: Fresh Produce (kineticist level 1 impulse, pf2e 8.7.2, Rage of Elements). Pure rules, no Foundry globals:
 * "Choose a creature in your kinetic aura. The produce grows in their open hand, or at their feet if they have no open hands. The produce
 * has light Bulk. A creature can eat it with an Interact action to regain (n+1)d4 + (5n+1) HP, n = floor((max(1, level) - 1) / 2); this is a
 * healing vitality effect. The creature feels full for 10 minutes, during which it has resistance 2 to void damage and can't eat another
 * piece of produce. Produce not consumed by the start of your next turn withers away. Level (+2): the healing increases by 1d4+5 and the
 * resistance by 2." The reviewed text is pinned by description hash; a reworded feat is not offered. The level is the kineticist's.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const FRESH_PRODUCE_SLUG = "fresh-produce";
export const FRESH_PRODUCE_HASH = "0dee31424e6acc";
/** The system's own Effect: Fresh Produce (feat-effects): 10 minutes, a void Resistance rule scaled by the effect's origin level. */
export const FRESH_PRODUCE_EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.2GWZgsvMJF9DN0DO";
export const FRESH_PRODUCE_EFFECT_SLUG = "effect-fresh-produce";
/** `flags[MODULE_ID][PRODUCE_FLAG]` on the consumable: { sourceActorId, sourceActorUuid, sourceCombatId, round, level }. */
export const PRODUCE_FLAG = "freshProduce";
/** Set on the chat cards this module posts, so the player-use handler never reads one of its own. */
export const PRODUCE_CARD_FLAG = "freshProduceCard";
/** The kinetic aura's size when nothing says otherwise (the module's own Channel Elements picks it). */
export const DEFAULT_AURA_FEET = 10;

/** True when `description` is exactly the reviewed pf2e 8.7.2 text (the hash is the pin). */
export function isReviewedFreshProduce(description) {
  if (typeof description !== "string" || !description) return false;
  return descriptionHash(description) === FRESH_PRODUCE_HASH;
}

const stepOf = (level) => (typeof level === "number" && Number.isFinite(level) ? Math.floor((Math.max(1, level) - 1) / 2) : 0);

/** `{ n, dice, flat, formula }` for the kineticist's `level`: (n+1)d4 + (5n+1). A missing or non-numeric level is level 1. */
export function produceHeal(level) {
  const n = stepOf(level);
  const dice = n + 1;
  const flat = n * 5 + 1;
  return { n, dice, flat, formula: `${dice}d4 + ${flat}` };
}

/** The void resistance the system's effect grants, 2 * (1 + floor((level - 1) / 2)) from its origin's level (informational: the effect's own rule computes it). */
export function resistanceFor(level) {
  return 2 * (1 + stepOf(level));
}

/** The note for the card and the produce's description tail. */
export function produceNote(level) {
  return `Whoever eats it (an Interact action) feels full for 10 minutes: resistance ${resistanceFor(level)} to void damage, and no other piece of produce. Produce not eaten by the start of the grower's next turn withers away.`;
}

/** The consumable's creation data: light Bulk, one use, the inline heal at the grower's level, the grower's flag. */
export function produceSource({ level, sourceActorId, sourceActorUuid = null, sourceCombatId = null, round = null }) {
  const heal = produceHeal(level);
  return {
    type: "consumable",
    name: "Fresh Produce",
    img: "icons/consumables/fruit/blueberry-cluster-blue.webp",
    system: {
      slug: "fresh-produce-item",
      category: "other",
      quantity: 1,
      uses: { value: 1, max: 1, autoDestroy: true },
      bulk: { value: 0.1 },
      traits: { value: ["healing", "vitality"] },
      description: { value: `<p>A nourishing nut, vegetable, seed, or fruit. Eat it with an Interact action to regain @Damage[(${heal.dice}d4+${heal.flat})[vitality,healing]] HP; this is a healing vitality effect.</p><p>${produceNote(level)}</p>` },
    },
    flags: { [MODULE_ID]: { [PRODUCE_FLAG]: { sourceActorId, sourceActorUuid, sourceCombatId, round, level } } },
  };
}

const flagOf = (item) => {
  const flag = item?.flags?.[MODULE_ID]?.[PRODUCE_FLAG];
  return flag && typeof flag === "object" ? flag : null;
};

/** True for a consumable this module grew as Fresh Produce (the flag object is the mark). */
export function isProduce(item) {
  return item?.type === "consumable" && flagOf(item) !== null;
}

/** The flag object of a produce item, or null. */
export function produceFlag(item) {
  return isProduce(item) ? flagOf(item) : null;
}

/** True when `item` is the grower's produce from an older round than `round` (it withers at the start of the grower's next turn). */
export function isWithered(item, { growerId, round } = {}) {
  const flag = produceFlag(item);
  if (!flag || !growerId || flag.sourceActorId !== growerId) return false;
  return Number.isFinite(round) && Number.isFinite(flag.round) && flag.round < round;
}

/** True when `item` is produce grown in combat `combatId` (the combat-end sweep). */
export function producedInCombat(item, combatId) {
  const flag = produceFlag(item);
  return !!flag && !!combatId && flag.sourceCombatId === combatId;
}

/** `total` healing limited to the HP missing (`hp` is `{ value, max }`); a missing max is uncapped, a bad total is 0. */
export function cappedHeal(total, hp) {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const missing = Number.isFinite(hp?.max) && Number.isFinite(hp?.value) ? Math.max(0, hp.max - hp.value) : Infinity;
  return Math.min(total, missing);
}
