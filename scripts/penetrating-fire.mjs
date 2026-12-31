/**
 * #2283: the Gunslinger's Penetrating Fire (firearm-state.mjs GUNSLINGER_FEATS): "Choose two targets, one of which would give
 * the other lesser cover against your ranged attacks. Make a single ranged Strike with the required weapon against both
 * targets. This attack ignores any lesser cover the nearer target provides the other. Roll damage only once and apply it to
 * each creature you hit. Penetrating Fire counts as two attacks for your multiple attack penalty."
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there (the Strike roll,
 * the turn state, opponent lookup, line of sight, the defeat seam) arrives as `core`, handed in by the dispatch line in
 * executeGunslingerFeat. The cover readers are pure over the plain input `coverBetween` takes (cover-calc.mjs), which the
 * real coverInputFor builds from the live scene.
 */
import { anySegmentSees, nearestSquares } from "./troop-reach.mjs"; // #4441
import { ammoLoaded, firearmFunctional, isRangedFirearm, maxRangeFeet, wieldedWeapons } from "./firearm-state.mjs";
import { COVER_BONUS, coverBetween } from "./cover-calc.mjs";
import { degreeOfSuccess, isHitOutcome } from "./npc-reactions.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { doubleOnCrit } from "./npc-move-trailing.mjs";
import { rollStrikeDamage } from "./strike-damage.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * Whether the creature `nearId` (a token id in `input.creatures`) on its own gives the target lesser cover: no wall, no cover
 * item and no Take Cover effect counted, only that creature. `input` is the plain input `coverBetween` takes for the FAR
 * target; the nearer foe is one of its `creatures`. A creature two sizes larger gives standard cover, so it is not a pair.
 */
export function lesserCoverFromNear(input, nearId) {
  if (!input || input.lineBlocked) return false;
  const near = (input.creatures ?? []).find((c) => c.id === nearId);
  if (!near) return false;
  return coverBetween({ ...input, creatures: [near], coverCells: [], targetEffectLevel: null, lineBlocked: false }).level === "lesser";
}

/**
 * The cover the far target keeps once the nearer foe's is ignored: `coverBetween` over the same input minus that creature (a
 * wall, a cover item, other creatures and a Take Cover effect still count), plus `extraBonus`, the AC bonus that cover adds
 * beyond what the target's own AC already carries (its Take Cover effect). The input is not mutated.
 */
export function farCoverIgnoringNear(input, nearId) {
  const rest = { ...input, creatures: (input?.creatures ?? []).filter((c) => c.id !== nearId) };
  const result = coverBetween(rest);
  const existing = COVER_BONUS[input?.targetEffectLevel ?? "none"] ?? 0;
  return { ...result, extraBonus: result.level === "noLineOfEffect" ? 0 : Math.max(0, (result.bonus ?? 0) - existing) };
}

/** The wielded weapons `actor` can take Penetrating Fire with: a loaded, working firearm or crossbow. The feat text has no
 * misfire, so this is not gated on the owner-pinned misfire rule. */
export function penetratingFireWeapons(actor) {
  return wieldedWeapons(actor).filter((w) => isRangedFirearm(w) && firearmFunctional(w) && ammoLoaded(w));
}

/** The vocabulary summary line. */
export function penetratingFireSummary({ itemName, nearLabel, farLabel, weaponName }) {
  return `${itemName} (2 actions): shoot ${nearLabel} and ${farLabel}, which stands behind it, with one attack roll from your ${weaponName}; the cover ${nearLabel} gives ${farLabel} is ignored, damage is rolled once and applied to each foe hit, and it counts as two attacks for your multiple attack penalty`;
}

// ---- the executor ----

/** A copy of `strike` whose damage() and critical() record the roll they return, so the one damage roll the Strike path
 * makes for the near foe can be applied to the far foe too. Everything else (variants, item, slug) is the original's. */
function recordingStrike(strike, record) {
  const wrap = (name, crit) => async (...args) => {
    const roll = await strike[name](...args);
    if (roll) Object.assign(record, { roll, crit });
    return roll;
  };
  return Object.create(strike, {
    damage: { value: wrap("damage", false), enumerable: true },
    critical: { value: wrap("critical", true), enumerable: true },
  });
}

const armorClassOf = (actor) => actor?.armorClass?.value ?? actor?.system?.attributes?.ac?.value;
const hits = (degree) => isHitOutcome(degree);

/**
 * The damage the far foe takes from the one roll. `record` is the near foe's Strike damage roll (`crit` set when it was the
 * critical roll), or empty when the near Strike missed and rolled nothing: then the damage is rolled now, once, at the far
 * foe's own degree. Otherwise the same roll is used: doubled (the module's doubleOnCrit, which spares a creature immune to
 * critical hits) when only the far foe was critically hit, halved back to one hit when only the near foe was.
 */
async function farDamageRoll(record, degree, { strike, far, withDialogsSuppressed }) {
  const critical = degree === "criticalSuccess";
  if (!record.roll) {
    return withDialogsSuppressed(() => rollStrikeDamage(strike, { target: { document: far.token }, outcome: degree, createMessage: true }));
  }
  if (critical === record.crit) return record.roll;
  return critical ? doubleOnCrit(record.roll, degree, far.actor) : record.roll.alter(0.5, 0);
}

/**
 * Executes a Penetrating Fire pick: `candidate` carries the weapon, `targetId` (the nearer foe) and `secondTargetId` (the
 * farther). `ctx` is `{ target, feet, noop }` (the near combatant, its distance and the "nothing happened" result); `core`
 * the collaborators from dungeon-combat.mjs: `{ rollAndApplyStrikeAtVariant, getAgentTurnState, coverInputFor,
 * resolveOpponent, hasLineOfSight, pf2eDistanceFeet, applyDefeatIfReducedToZero, withDialogsSuppressed, strikeUsable,
 * HIT_TONES, REACH_EPSILON }`. Everything is re-read now (weapon, both foes, range, line of effect, the lesser cover); a pick
 * that no longer holds returns `noop` and spends nothing. Never throws past the Strike itself.
 */
export async function executePenetratingFire(combat, combatant, candidate, now, ctx, core) {
  const { target: near, feet: nearFeet, noop } = ctx;
  const actor = combatant.actor;
  const weapon = penetratingFireWeapons(actor).find((w) => w.id === candidate.weaponId);
  if (!weapon) return noop;
  const far = candidate.secondTargetId ? core.resolveOpponent(combat, combatant, candidate.secondTargetId) : null;
  if (!far || far === near || far.id === near.id || far.isDefeated || !anySegmentSees(combatant, far, (a, b) => core.hasLineOfSight(combat, a, b))) return noop;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const farFeet = nearestSquares(combatant, far, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)); // #4441
  const range = maxRangeFeet(weapon);
  if (range === null || nearFeet > range + core.REACH_EPSILON || farFeet > range + core.REACH_EPSILON || !(nearFeet < farFeet)) return noop;
  const farInput = core.coverInputFor(combat, combatant, far);
  if (!lesserCoverFromNear(farInput, near.token.id)) return noop;
  const strike = (actor.system?.actions ?? []).find((a) => core.strikeUsable(a) && a.item?.id === weapon.id && (a.item?.slug ?? a.slug ?? a.label) === candidate.weaponSlug);
  if (!strike) return noop;

  const { extraBonus } = farCoverIgnoringNear(farInput, near.token.id);
  const { mapIncrement } = core.getAgentTurnState(combat, combatant.id);
  const report = {};
  const record = { roll: null, crit: false };
  // The system's own Strike roll spends the round (once) and rolls and applies the near foe's damage.
  const outcome = await core.rollAndApplyStrikeAtVariant(combat, combatant, near, candidate.weaponSlug, mapIncrement, { report, strikeAction: recordingStrike(strike, record) });
  if (outcome === null || outcome === undefined) return noop; // nothing was spent

  const tone = (degree) => (core.HIT_TONES.has(degree) ? "success" : "failure");
  const results = [{ targetId: near.id, text: `${weapon.name}: ${outcome}`, tone: tone(outcome) }];
  const strikeRecords = [{ slug: candidate.weaponSlug, targetId: near.id, outcome }];
  const notes = [];
  const total = Number(report.attackRoll?.total);
  const ac = armorClassOf(far.actor);
  if (!Number.isFinite(total)) {
    results.push({ targetId: far.id, text: `${far.name}: no attack roll to compare -- resolve by hand`, tone: "neutral" });
    notes.push(`${now.item.name}: the Strike made no attack roll (a concealment flat check missed), so ${far.name} was not compared -- resolve it by hand.`);
  } else if (typeof ac !== "number") {
    results.push({ targetId: far.id, text: `${far.name}: no AC -- resolve by hand`, tone: "neutral" });
  } else {
    const degree = degreeOfSuccess(total, ac + extraBonus, naturalD20(report.attackRoll));
    strikeRecords.push({ slug: candidate.weaponSlug, targetId: far.id, outcome: degree });
    let text = `${far.name}: ${degree}`;
    if (hits(degree) && !far.isDefeated) {
      try {
        const roll = await farDamageRoll(record, degree, { strike, far, withDialogsSuppressed: core.withDialogsSuppressed });
        if (roll) {
          await far.actor.applyDamage({ damage: roll, token: far.token, outcome: degree }); // dmg-reaction: counter a feat rider
          await core.applyDefeatIfReducedToZero(far);
          text += `; takes ${roll.total ?? "?"} damage`;
        } else {
          notes.push(`${now.item.name}: no damage roll for ${far.name} -- apply it by hand.`);
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #2283: ${now.item.name} damage against ${far.name} failed:`, err?.message ?? err);
        notes.push(`${now.item.name}: the damage against ${far.name} failed -- apply it by hand.`);
      }
    }
    results.push({ targetId: far.id, text, tone: tone(degree) });
  }
  notes.unshift(`One attack roll (${Number.isFinite(total) ? total : "?"}) compared to each foe's AC; the cover ${near.name} gives ${far.name} is ignored (${far.name}'s AC ${typeof ac === "number" ? `${ac}${extraBonus ? ` + ${extraBonus} for its other cover` : ""}` : "unknown"}); damage is rolled once.`);
  return { performed: true, attacks: 2, strikeRecords, results, gmNote: notes.join("\n") };
}
