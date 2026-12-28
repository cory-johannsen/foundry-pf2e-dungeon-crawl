/**
 * #3319: the two trigger-timed self-effect feats the module can answer, as pure leaves (the live wiring is trigger-timed-live.mjs).
 *
 *  - Guided by the Stars (lizardfolk 5, fortune, once per day; "You are about to attempt a skill check or saving throw. You roll twice
 *    and take the better result"): for an AI-controlled character, immediately before a save the module rolls against a hostile
 *    effect, the pack's own effect is created with its `saving-throw` choice baked in; pf2e's RollTwice (keep higher,
 *    `removeAfterRoll`) reads it from the actor at roll time and removes it after the roll, and the feat's daily use is spent.
 *    Saves only: a skill check is an action the AI chose itself. The +1 night bonus needs `night-time` and `can-see-stars`, never
 *    true underground, so it is never granted (correct RAW).
 *  - Living Fortification (gunslinger, free; "You roll initiative. Interact to draw a firearm or crossbow ... +1 circumstance bonus
 *    to AC until the end of your first turn, or +2 if the chosen weapon has the parry trait"): draws the firearm or crossbow and
 *    applies the pack's own effect with its `bonus` choice (2 with a parry weapon, else 1).
 * Recall Under Pressure is never offered (stance-choice-review.json records why). Collaborators come in by injection.
 */
import { isFrequencyAvailable, frequencySpendUpdate } from "./frequency-refill.mjs";
import { selectChoice } from "./feat-effect-choices.mjs";
import { isRangedFirearm } from "./firearm-state.mjs";
import { areHostile } from "./force-hostility.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const GUIDED_FEAT_SLUG = "guided-by-the-stars";
export const GUIDED_EFFECT_SLUG = "effect-guided-by-the-stars";
// The compendium effects resolve by id only live (a name-style uuid returns null, found by the #3319 live probe); the feat's own system.selfEffect.uuid is tried first.
export const GUIDED_EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.raLQ458uiyd3lI2K";
const GUIDED_FLAG = "effectGuidedByTheStars";
const GUIDED_CHOICE = "saving-throw";
const SAVES = new Set(["fortitude", "reflex", "will"]);

export const FORTIFICATION_EFFECT_SLUG = "effect-living-fortification";
export const FORTIFICATION_EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.fRlvmul3LbLo2xvR";
const FORTIFICATION_FLAG = "bonus";

const itemsOf = (actor) => Array.from(actor?.items ?? []);
const effectsOf = (actor) => Array.from(actor?.itemTypes?.effect ?? []);
const slugOf = (i) => i?.slug ?? i?.system?.slug ?? null;
const hasEffect = (actor, slug) => effectsOf(actor).some((e) => slugOf(e) === slug);
const isAi = (combatant) => combatant?.getFlag?.(MODULE_ID, "agentControlled") === true;

/** The index and choice values of the effect source's ChoiceSet with this `flag`, or null. */
function choiceSetOf(source, flag) {
  const rules = source?.system?.rules;
  const index = Array.isArray(rules) ? rules.findIndex((r) => r?.key === "ChoiceSet" && r.flag === flag) : -1;
  return index < 0 ? null : { index, values: (rules[index].choices ?? []).map((c) => c?.value) };
}

/** The effect for `item`: its own `system.selfEffect.uuid` first, then the real-id `fallback`; null when neither resolves. */
async function loadSelfEffect(deps, item, fallback) {
  const own = item?.system?.selfEffect?.uuid;
  for (const uuid of [...new Set([own, fallback].filter(Boolean))]) {
    const effect = await deps.loadEffect?.(uuid);
    if (typeof effect?.toObject === "function") return effect;
  }
  return null;
}

/** Fail closed with a logged reason (never silent): nothing is applied or spent. */
function skip(combatant, why, feat = "Guided by the Stars") {
  console.warn(`${MODULE_ID} | #3319: ${feat} skipped for ${combatant?.name}: ${why}`);
  return { applied: false, performed: false };
}


/**
 * Guided by the Stars, run immediately before the module rolls a save for `combatant`. deps: { combat (the combat both belong to, for the sides), originIsHazard (#4112: the origin is a hazard or trap, which has no side: the hostility test is skipped), origin (the combatant the effect
 * comes from), saveSlug (the statistic about to be rolled), loadEffect(uuid), sourceOf(combatant, item, effect), now }.
 * Resolves `{ applied: boolean }`; never throws. Nothing is spent unless the effect was created.
 */
export async function applyGuidedByTheStars(combatant, deps = {}) {
  const none = { applied: false };
  try {
    const actor = combatant?.actor;
    if (actor?.type !== "character" || !SAVES.has(deps.saveSlug)) return none;
    const feat = itemsOf(actor).find((i) => i?.type === "feat" && slugOf(i) === GUIDED_FEAT_SLUG);
    if (!feat) return none;
    // #4104: from here the creature HAS the feat, so a decline says why (debug level: it is routine, but never silent)
    const declined = (why) => { console.debug(`${MODULE_ID} | #3319: Guided by the Stars not applied for ${combatant?.name}: ${why}`); return none; };
    if (!isAi(combatant)) return declined("player-controlled");
    if (!deps.originIsHazard && !areHostile(deps.combat ?? null, deps.origin, combatant)) return declined("the save's origin is not hostile to it");
    if (!feat.system?.frequency) return declined("the feat has no frequency to spend");
    if (!isFrequencyAvailable(feat, deps.now)) return declined("no use left");
    if (hasEffect(actor, GUIDED_EFFECT_SLUG)) return declined("the effect is already on it");
    const effect = await loadSelfEffect(deps, feat, GUIDED_EFFECT_UUID);
    if (!effect) return skip(combatant, `the effect ${GUIDED_EFFECT_UUID} could not be loaded`);
    const source = deps.sourceOf?.(combatant, feat, effect);
    const set = choiceSetOf(source, GUIDED_FLAG);
    if (!set || !set.values.includes(GUIDED_CHOICE)) return skip(combatant, "the effect no longer offers the saving-throw choice");
    const baked = selectChoice(source, set.index, GUIDED_CHOICE);
    const spend = frequencySpendUpdate(feat, deps.now);
    if (!baked || !spend) return none;
    const made = await actor.createEmbeddedDocuments("Item", [baked]);
    try {
      await feat.update(spend);
    } catch (err) {
      console.error(`${MODULE_ID} | #3319: spending Guided by the Stars failed for ${combatant?.name}; taking the effect back:`, err?.message ?? err);
      const ids = Array.from(made ?? []).map((d) => d?.id).filter(Boolean);
      if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids).catch(() => {});
      return none;
    }
    return { applied: true };
  } catch (err) {
    console.error(`${MODULE_ID} | #3319: Guided by the Stars failed for ${combatant?.name}:`, err?.message ?? err);
    return none;
  }
}

const hasTrait = (weapon, trait) => Array.from(weapon?.system?.traits?.value ?? weapon?.traits ?? []).includes(trait);
const heldHands = (item) => (item?.system?.equipped?.carryType === "held" ? Number(item.system.equipped.handsHeld) || 0 : 0);
const handsNeeded = (weapon) => (weapon?.system?.usage?.value === "held-in-two-hands" ? 2 : 1);

/**
 * The weapon Living Fortification uses and what it costs: `{ weapon, bonus, draw }` or null. A firearm or crossbow already held needs no
 * draw; otherwise one carried at the ready (`worn`) is drawn when enough hands are free. A parry weapon (+2) beats any other (+1); among
 * equals one already held, then the first carried.
 */
export function fortificationWeapon(actor) {
  const free = 2 - itemsOf(actor).reduce((n, i) => n + heldHands(i), 0);
  const options = itemsOf(actor)
    .filter((w) => w?.type === "weapon" && isRangedFirearm(w))
    .map((weapon, order) => {
      const held = heldHands(weapon) > 0;
      const carried = weapon.system?.equipped?.carryType === "worn";
      return { weapon, order, held, usable: held || (carried && handsNeeded(weapon) <= free), bonus: hasTrait(weapon, "parry") ? 2 : 1, draw: !held };
    })
    .filter((o) => o.usable)
    .sort((a, b) => b.bonus - a.bonus || Number(b.held) - Number(a.held) || a.order - b.order);
  return options[0] ?? null;
}

/**
 * Living Fortification (free, "You roll initiative"). deps: { loadEffect(uuid), sourceOf(combatant, item, effect), chat(html), esc? }.
 * With no firearm or crossbow it can use, nothing happens. The effect is loaded and checked before the weapon is drawn, so a
 * failure there draws nothing. Resolves `{ performed: false }` or `{ performed: true, bonus, weapon }`; never throws.
 */
export async function useLivingFortification(combatant, item, deps = {}) {
  const none = { performed: false };
  try {
    const actor = combatant?.actor;
    if (!actor || hasEffect(actor, FORTIFICATION_EFFECT_SLUG)) return none;
    const pick = fortificationWeapon(actor);
    if (!pick) return none;
    const effect = await loadSelfEffect(deps, item, FORTIFICATION_EFFECT_UUID);
    if (!effect) return skip(combatant, `the effect ${FORTIFICATION_EFFECT_UUID} could not be loaded`, "Living Fortification");
    const source = deps.sourceOf?.(combatant, item, effect);
    const set = choiceSetOf(source, FORTIFICATION_FLAG);
    if (!set || !set.values.includes(pick.bonus)) return skip(combatant, `the effect does not offer the bonus ${pick.bonus}`, "Living Fortification");
    const baked = selectChoice(source, set.index, pick.bonus);
    if (!baked) return none;
    if (pick.draw) await pick.weapon.update({ "system.equipped.carryType": "held", "system.equipped.handsHeld": handsNeeded(pick.weapon) });
    await actor.createEmbeddedDocuments("Item", [baked]);
    const esc = deps.esc ?? ((v) => String(v));
    await deps.chat?.(
      `<p><strong>${esc(combatant.name)}</strong> ${pick.draw ? "draws" : "readies"} its ${esc(pick.weapon.name)} and positions it defensively (Living Fortification): +${pick.bonus} circumstance bonus to AC until the end of its first turn.</p>`,
    );
    return { performed: true, bonus: pick.bonus, weapon: pick.weapon.name };
  } catch (err) {
    console.error(`${MODULE_ID} | #3319: Living Fortification failed for ${combatant?.name}:`, err?.message ?? err);
    return none;
  }
}
