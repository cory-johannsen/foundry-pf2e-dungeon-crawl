/**
 * #2281: the Gunslinger's Called Shot (firearm-state.mjs GUNSLINGER_FEATS): "Declare a part of your foe's anatomy to target and
 * make a ranged weapon Strike. If you hit and deal damage, the target takes one of the following effects, based on the body part
 * you targeted." Arms: Enfeebled 2 until the end of your next turn (a critical hit adds Enfeebled 1 for 1 minute); head: Stupefied 2
 * (Stupefied 1 for 1 minute); legs: a -10-foot status penalty to its Speeds (-5 feet for 1 minute); wings: a flying target falls 20
 * feet (40 on a critical hit), without fall damage.
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there (the Strike roll and
 * the turn state) arrives as `core`, handed in by the dispatch line in executeGunslingerFeat. The readers below are pure over the
 * actor and its token; the part scorer itself is firearm-state.mjs's `scoreCalledShotPart`.
 *
 * The pack's `Effect: Called Shot` is not used: it carries two interactive ChoiceSets (the degree and the part, arms/head/legs only,
 * no wings) and the module's self-effect screen treats an unresolved ChoiceSet as unsafe. The effects are built by hand, mirroring
 * the pack's rule values (tests compare them).
 */
import { ammoLoaded, calledShotParts, firearmFunctional, isHeadless, isRangedFirearm, maxRangeFeet, misfireRulePinned, scoreCalledShotPart, wieldedWeapons } from "./firearm-state.mjs";
import { actorSpeedsOf } from "./form-strikes.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs";
import { totalHitPoints } from "./stunning-blows.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const CALLED_SHOT_KIND = "calledShot";

// ---- the offer ----

const listOf = (v) => (Array.isArray(v) ? v : Array.from(v ?? []));
const traitsOfItem = (item) => listOf(item?.system?.traits?.value ?? item?.traits);

/** The wielded weapons Called Shot can be made with: a loaded, working firearm or crossbow. Empty while the owner-pinned misfire
 * rule is unpinned (the table's Gunslinger firearm Strikes are all gated on it, as Paired Shots is). */
export function calledShotWeapons(actor) {
  if (!misfireRulePinned()) return [];
  return wieldedWeapons(actor).filter((w) => isRangedFirearm(w) && firearmFunctional(w) && ammoLoaded(w));
}

/** The vocabulary summary line. */
export function calledShotSummary({ itemName, foeLabel, weaponName, part }) {
  const effect = {
    arms: "a hit that deals damage makes it Enfeebled 2 until the end of your next turn (a critical hit adds Enfeebled 1 for 1 minute)",
    head: "a hit that deals damage makes it Stupefied 2 until the end of your next turn (a critical hit adds Stupefied 1 for 1 minute)",
    legs: "a hit that deals damage gives it a -10-foot status penalty to its Speeds until the end of your next turn (a critical hit adds -5 feet for 1 minute)",
    wings: "a hit that deals damage makes it fall 20 feet (40 on a critical hit) with no fall damage",
  }[part] ?? "a hit that deals damage applies that part's effect";
  return `${itemName} (2 actions): shoot ${foeLabel} in the ${part} with your ${weaponName}; ${effect}`;
}

// ---- reading a target ----

/** A Strike entry or a melee item is ranged: the live `isRanged` getter, else a range or a thrown / range-increment trait. */
function strikeIsRanged(item) {
  if (item?.isRanged === true) return true;
  if (item?.isRanged === false) return false;
  const range = item?.system?.range;
  if (typeof range === "number" ? range > 0 : !!range?.increment || !!range?.value) return true;
  return traitsOfItem(item).some((t) => /^(thrown|range-increment)/.test(String(t)));
}

/** Whether the best Strike of `actor` (the highest modifier; a tie goes to melee) is a melee one. False with no Strike. */
function bestStrikeIsMelee(actor) {
  const strikes = listOf(actor?.system?.actions).filter((a) => a?.type === "strike");
  const rows = strikes.length
    ? strikes.map((a) => ({ ranged: strikeIsRanged(a.item), modifier: Number(a.totalModifier) || 0 }))
    : listOf(actor?.items).filter((i) => i?.type === "melee").map((i) => ({ ranged: strikeIsRanged(i), modifier: Number(i.system?.bonus?.value) || 0 }));
  if (!rows.length) return false;
  const best = (ranged) => Math.max(...rows.filter((r) => r.ranged === ranged).map((r) => r.modifier), -Infinity);
  return best(false) >= best(true);
}

/** A spellcasting entry, or a spell-like action (an action item with the spell trait). Reads both the live itemTypes Arrays and
 * the plain items Array (the compendium shape). */
function isCaster(actor) {
  const entries = listOf(actor?.itemTypes?.spellcastingEntry);
  if (entries.length) return true;
  const items = listOf(actor?.items);
  if (items.some((i) => i?.type === "spellcastingEntry")) return true;
  const actions = [...listOf(actor?.itemTypes?.action), ...items.filter((i) => i?.type === "action")];
  return actions.some((a) => traitsOfItem(a).includes("spell"));
}

/** `{ flying, caster, headless, meleeBest }` for a target creature: flying is a fly Speed above 0 (actorSpeedsOf reads the live
 * `movement.speeds` and the source `attributes.speed`) with the token raised above the ground. Never throws. */
export function calledShotFactsOf(actor, token) {
  const read = (fn) => { try { return fn(); } catch { return false; } };
  return {
    flying: read(() => (actorSpeedsOf(actor).fly ?? 0) > 0 && (Number(token?.elevation) || 0) > 0),
    caster: read(() => isCaster(actor)),
    headless: read(() => isHeadless(actor)),
    meleeBest: read(() => bestStrikeIsMelee(actor)),
  };
}

/** The part to declare against `target` (a combatant-like `{ actor, token }`). */
export function calledShotPartFor(target) {
  return scoreCalledShotPart(calledShotFactsOf(target?.actor, target?.token));
}

/** The parts legal for `target` now. */
export function calledShotPartsFor(target) {
  const { flying, headless } = calledShotFactsOf(target?.actor, target?.token);
  return calledShotParts({ flying, headless });
}
