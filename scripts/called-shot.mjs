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
import { ammoLoaded, calledShotParts, firearmFunctional, isHeadless, isRangedFirearm, maxRangeFeet, scoreCalledShotPart, wieldedWeapons } from "./firearm-state.mjs";
import { hasFlySpeed } from "./fly-speed.mjs"; // #3775
import { conditionItemUuid } from "./condition-uuid.mjs";
import { totalHitPoints } from "./stunning-blows.mjs";
import { withModuleEndsWithCombat } from "./combat-scoped-effect.mjs"; // #2905
import { createCopiesOnEachSegment } from "./troop-segments.mjs"; // #3479

const MODULE_ID = "pf2e-dungeon-crawl";
export const CALLED_SHOT_KIND = "calledShot";

// ---- the offer ----

const listOf = (v) => (Array.isArray(v) ? v : Array.from(v ?? []));
const traitsOfItem = (item) => listOf(item?.system?.traits?.value ?? item?.traits);

/** The wielded weapons Called Shot can be made with: a loaded, working firearm or crossbow. Not gated on the owner-pinned misfire
 * rule: Called Shot's text has no misfire and none is applied (only the feats that apply a misfire are gated on it). */
export function calledShotWeapons(actor) {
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

/** `{ flying, caster, headless, meleeBest }` for a target creature: flying is a fly Speed above 0 (fly-speed.mjs reads the live
 * `movement.speeds` and the source `attributes.speed`) with the token raised above the ground. Never throws. */
export function calledShotFactsOf(actor, token) {
  const read = (fn) => { try { return fn(); } catch { return false; } };
  return {
    flying: read(() => hasFlySpeed(actor) && (Number(token?.elevation) || 0) > 0), // #3775: the shared reader (the prepared value, a rule-granted Speed counts)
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

// ---- the effects ----

const PART_LABEL = { arms: "Arms", head: "Head", legs: "Legs", wings: "Wings" };
const PART_CONDITION = { arms: "enfeebled", head: "stupefied" };
const PART_ICON = { arms: "icons/svg/combat.svg", head: "icons/svg/daze.svg", legs: "icons/svg/down.svg" };

/** The rule elements of one part's effect, mirroring the pack's `Effect: Called Shot` (9yDGgsjW3vTZt0ez) and `Effect: Called Shot
 * (Critical)` (kcxz1zHReNt8zm8Y) values without their interactive ChoiceSets and predicates: the short effect grants the
 * condition at 2 (a badge-value upgrade, in memory) or a -10 status penalty to all Speeds; the critical one grants the condition at
 * its default 1 (the pack's own GrantItem has no alteration) or a -5 status penalty. PF2e takes the higher condition and the worse
 * status penalty, so the two never stack (the pack's predicates only keep them apart). */
function ruleElements(part, critical) {
  if (part === "legs") return [{ key: "FlatModifier", selector: "all-speeds", type: "status", value: critical ? -5 : -10, hideIfDisabled: true }];
  const grant = { key: "GrantItem", uuid: conditionItemUuid(PART_CONDITION[part]), inMemoryOnly: true };
  return [critical ? grant : { ...grant, alterations: [{ mode: "upgrade", property: "badge-value", value: 2 }] }];
}

const EFFECT_TEXT = {
  arms: ["Enfeebled 2", "Enfeebled 1"],
  head: ["Stupefied 2", "Stupefied 1"],
  legs: ["a -10-foot status penalty to all Speeds", "a -5-foot status penalty to all Speeds"],
};

/**
 * The effect sources Called Shot puts on the TARGET for `part`: one for a hit that dealt damage (until the end of the Gunslinger's
 * next turn), and a second for a critical hit (1 minute); none for wings (a fall, not an effect) or an unknown part. The short effect
 * is a 1-round `turn-end` effect and the minute-long one a `turn-start` effect, both stamped with the Gunslinger's world time and
 * initiative (the #1762/#1876 idiom: PF2e counts the expiry from `system.start.initiative`) and the Gunslinger as origin, so
 * "until the end of your next turn" is the Gunslinger's turn, not the target's. `gunslinger` is the acting combatant, `target` the
 * target combatant, `item` the feat item (all optional: a source without them just has no start stamp or origin).
 */
export function calledShotEffectSources({ part, critical = false, gunslinger = null, target = null, item = null, worldTime = globalThis.game?.time?.worldTime ?? 0 } = {}) {
  if (!EFFECT_TEXT[part]) return [];
  const initiative = Number.isFinite(gunslinger?.initiative) ? gunslinger.initiative : null;
  const build = (isCritical) => withModuleEndsWithCombat({ // #2905: the short (rounds, turn-end) effect ends with the combat; the 1 minute one is world time
    name: `Effect: Called Shot (${PART_LABEL[part]}${isCritical ? ", Critical" : ""})`,
    type: "effect",
    img: item?.img ?? PART_ICON[part],
    system: {
      description: { value: `<p>Called Shot (${part}): ${EFFECT_TEXT[part][isCritical ? 1 : 0]} ${isCritical ? "for 1 minute" : "until the end of the Gunslinger's next turn"}.</p>` },
      duration: isCritical ? { value: 1, unit: "minutes", expiry: "turn-start", sustained: false } : { value: 1, unit: "rounds", expiry: "turn-end", sustained: false },
      ...(initiative === null ? {} : { start: { value: worldTime, initiative } }),
      ...(gunslinger?.actor?.uuid
        ? { context: { origin: { actor: gunslinger.actor.uuid, token: gunslinger.token?.uuid ?? null, item: item?.uuid ?? null, spellcasting: null, rollOptions: [] }, target: { actor: target?.actor?.uuid ?? null, token: target?.token?.uuid ?? null }, roll: null } }
        : {}),
      rules: ruleElements(part, isCritical),
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { calledShot: { part, critical: isCritical, sourceActorId: gunslinger?.actor?.id ?? null } } },
  });
  return critical ? [build(false), build(true)] : [build(false)];
}

// ---- wings ----

/** Lowers `target`'s token by `feet`, never below elevation 0 (a gradual fall: no damage, no Prone). Returns the feet actually
 * fallen; 0 when it is not above the ground or the write fails. Never throws. */
export async function lowerFlyingTarget(target, feet) {
  try {
    const doc = target?.token;
    const current = Number(doc?.elevation) || 0;
    if (current <= 0 || !(feet > 0)) return 0;
    const next = Math.max(0, current - feet);
    await doc.update({ elevation: next });
    return current - next;
  } catch (err) {
    console.warn(`${MODULE_ID} | #2281: lowering the flier failed:`, err?.message ?? err);
    return 0;
  }
}

// ---- the executor ----

/**
 * Executes a Called Shot pick: `candidate` carries `weaponId`, `weaponSlug`, `targetId` and `calledShotPart`; `ctx` is
 * `{ target, feet, noop }` (the combatant, its distance and the "nothing happened" result); `core` the collaborators from
 * dungeon-combat.mjs: `{ rollAndApplyStrikeAtVariant, getAgentTurnState, strikeUsable, REACH_EPSILON }`. Everything is re-read now
 * (the weapon, its Strike, the range, that the part is still legal for the target); a pick that no longer holds returns `noop` and
 * spends nothing. The Strike goes through the ordinary Strike path (MAP, ammunition), at the turn's current penalty; a hit counts
 * only when it took hit points off the target ("If you hit and deal damage"), read as Stunning Blows reads it.
 */
export async function executeCalledShot(combat, combatant, candidate, now, ctx, core) {
  const { target, feet, noop } = ctx;
  const actor = combatant.actor;
  const weapon = calledShotWeapons(actor).find((w) => w.id === candidate.weaponId);
  if (!weapon) return noop;
  const range = maxRangeFeet(weapon);
  if (range === null || feet > range + core.REACH_EPSILON) return noop;
  const part = candidate.calledShotPart;
  if (!calledShotPartsFor(target).includes(part)) return noop;
  const strike = (actor.system?.actions ?? []).find((a) => core.strikeUsable(a) && a.item?.id === weapon.id && (a.item?.slug ?? a.slug ?? a.label) === candidate.weaponSlug);
  if (!strike) return noop;
  const { mapIncrement } = core.getAgentTurnState(combat, combatant.id);
  const hpBefore = totalHitPoints(target.actor);
  const outcome = await core.rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement, { strikeAction: strike });
  if (outcome === null || outcome === undefined) return noop;
  const hit = outcome === "success" || outcome === "criticalSuccess";
  const critical = outcome === "criticalSuccess";
  const dealt = hpBefore - totalHitPoints(target.actor) > 0;
  const texts = [`${weapon.name}: ${outcome}`];
  const notes = [];
  if (hit && !dealt) {
    texts.push(`${now.item.name} (${part}): no damage, no effect`);
  } else if (hit && !target.isDefeated) {
    if (part === "wings") {
      const fallen = await lowerFlyingTarget(target, critical ? 40 : 20);
      if (fallen > 0) texts.push(`${now.item.name} (wings): ${target.name} falls ${fallen} feet, taking no damage`);
      else notes.push(`${now.item.name}: ${target.name} falls ${critical ? 40 : 20} feet (no fall damage); lower its token by hand.`);
    } else {
      try {
        for (const source of calledShotEffectSources({ part, critical, gunslinger: combatant, target, item: now.item })) {
          if (!(await createCopiesOnEachSegment(target, source)).ok) throw new Error("the creature dropped the effect"); // #3479: every troop segment, none claimed when the own actor dropped it (immune)
        }
        texts.push(`${now.item.name} (${part}): ${EFFECT_TEXT[part][0]} until the end of your next turn${critical ? `, and ${EFFECT_TEXT[part][1]} for 1 minute` : ""}`);
      } catch (err) {
        console.warn(`${MODULE_ID} | #2281: Called Shot's effect failed:`, err?.message ?? err);
        notes.push(`${now.item.name} (${part}): apply ${EFFECT_TEXT[part][0]} until the end of your next turn${critical ? ` and ${EFFECT_TEXT[part][1]} for 1 minute` : ""} to ${target.name} by hand.`);
      }
    }
  }
  return {
    performed: true,
    attacks: 1,
    strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
    results: [{ targetId: target.id, text: texts.join("; "), tone: hit ? "success" : "failure" }],
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}
