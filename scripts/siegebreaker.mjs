/**
 * #2284: the Gunslinger's Siegebreaker (class action) and Blast Tackle (level 14 feat). Both need a firearm with the kickback or scatter
 * trait, or a two-handed crossbow ("the required weapon").
 *
 * Siegebreaker: "Leap or Stride, then make a Strike with the required firearm or crossbow against an adjacent target. This Strike deals
 * an additional 3d8 bludgeoning damage and ignores 10 points of the target's Hardness ... After the Strike, you become Immobilized and
 * position the required weapon defensively, as the parry trait, gaining a +1 circumstance bonus to AC, or a +2 circumstance bonus if
 * the chosen weapon has the parry trait. Both effects last until the start of your next turn."
 * Blast Tackle: "Attempt to Grapple ... If your Grapple succeeds, you can immediately Strike the target of the Grapple with the required
 * weapon ... This Strike deals an additional 3d6 precision damage."
 *
 * The extra dice are the items' own rule elements (a toggleable RollOption and a DamageDice each), switched on through the system's
 * `toggleRollOption` just before the Strike and cleared in a `finally`, so the system rolls one damage roll (doubled on a critical
 * hit, resistance applied once). The Hardness bypass only matters against objects and shields and is a card note. The pack's
 * `Effect: Siegebreaker` has a ChoiceSet for the parry bonus, so the effect is hand-built. Leap is not modelled (a Stride only).
 *
 * This module never imports dungeon-combat.mjs (#2388): the core collaborators arrive as `core`.
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { ammoLoaded, firearmFunctional, handsOf, wieldedWeapons } from "./firearm-state.mjs";
import { setStrikeToggle } from "./combat-leaves.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const SIEGEBREAKER_KIND = "siegebreaker";
export const BLAST_TACKLE_KIND = "blastTackle";
/** The items' own toggleable roll options (domain `all` for Siegebreaker's, `strike-damage` for Blast Tackle's). */
export const SIEGEBREAKER_OPTION = "siegebreaker-damage";
export const BLAST_TACKLE_OPTION = "blast-tackle";
const SIEGEBREAKER_TOGGLE = Object.freeze({ domain: "all", option: SIEGEBREAKER_OPTION });
const BLAST_TACKLE_TOGGLE = Object.freeze({ domain: "strike-damage", option: BLAST_TACKLE_OPTION });
const HIT = new Set(["success", "criticalSuccess"]);

/** The weapon's traits: the prepared item's `traits` Set when it has one, else `system.traits.value` (an Array). */
function traitList(weapon) {
  return Array.from(weapon?.traits ?? weapon?.system?.traits?.value ?? []).map(String);
}

/** The weapon has the parry trait. */
export function hasParry(weapon) {
  return traitList(weapon).includes("parry");
}

/**
 * The required weapon: a firearm with the kickback or scatter trait (`scatter-N` and a bare `scatter` count: the pack's rule is
 * `item:trait:scatter`), or a two-handed crossbow (group crossbow, usage held in two hands); working.
 */
export function qualifiesForSiegebreaker(weapon) {
  if (!weapon || !firearmFunctional(weapon)) return false;
  const group = weapon.system?.group;
  if (group === "firearm") return traitList(weapon).some((t) => t === "kickback" || t === "scatter" || /^scatter-\d+$/.test(t));
  if (group === "crossbow") return handsOf(weapon) === 2;
  return false;
}

/** The wielded, loaded, qualifying weapons (loaded so the Strike can be made). */
export function siegebreakerWeapons(actor) {
  return wieldedWeapons(actor).filter((w) => qualifiesForSiegebreaker(w) && ammoLoaded(w));
}

/** The creature's land Speed in feet (live `movement.speeds.land.value`, else the source `attributes.speed.value`); 0 when unreadable. */
export function landSpeedFeet(actor) {
  const v = Number(actor?.system?.movement?.speeds?.land?.value ?? actor?.system?.attributes?.speed?.total ?? actor?.system?.attributes?.speed?.value);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * The hand-built `Effect: Siegebreaker` on the Gunslinger: Immobilized and a circumstance bonus to AC (+2 with parry, else +1) until the
 * start of its next turn (counted from its own initiative as #1762 does). Tagged agentSelfEffect + endsWithCombat so combat end removes it (its in-memory Immobilized goes with it).
 */
export function siegebreakerEffectSource({ parry = false, initiative = null, worldTime = globalThis.game?.time?.worldTime ?? 0, item = null } = {}) {
  return {
    name: "Effect: Siegebreaker",
    type: "effect",
    img: item?.img ?? "icons/svg/clockwork.svg",
    system: {
      description: { value: `<p>You are Immobilized and gain a +${parry ? 2 : 1} circumstance bonus to AC until the start of your next turn.</p>` },
      duration: { expiry: "turn-start", sustained: false, unit: "rounds", value: 1 },
      ...(Number.isFinite(initiative) ? { start: { value: worldTime, initiative } } : {}),
      rules: [
        { inMemoryOnly: true, key: "GrantItem", uuid: conditionItemUuid("immobilized") },
        { key: "FlatModifier", selector: "ac", type: "circumstance", value: parry ? 2 : 1 },
      ],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, endsWithCombat: true } },
  };
}

export function siegebreakerSummary({ itemName, foeLabel, weaponName }) {
  return `${itemName} (2 actions): Stride to ${foeLabel} and Strike with your ${weaponName} for an extra 3d8 bludgeoning damage, then you are Immobilized with a circumstance bonus to AC until your next turn`;
}

export function blastTackleSummary({ itemName, foeLabel, weaponName }) {
  return `${itemName} (2 actions): Grapple ${foeLabel}; on a success Strike it with your ${weaponName} for an extra 3d6 precision damage`;
}

const hitTone = (outcome) => (HIT.has(outcome) ? "success" : "failure");

/** Runs `strike()` with the item's toggle on; the toggle is cleared on every exit path. `null` when it could not be switched on. */
async function withToggle(actor, toggle, item, strike) {
  if (!(await setStrikeToggle(actor, toggle, item, true))) return null;
  try {
    return { outcome: await strike() };
  } finally {
    await setStrikeToggle(actor, toggle, item, false);
  }
}

/** The ready Strike of `weapon` (by item id and the candidate's slug), or undefined. */
function strikeOf(actor, weapon, slug, core) {
  return (actor.system?.actions ?? []).find((a) => core.strikeUsable(a) && a.item?.id === weapon.id && (a.item?.slug ?? a.slug ?? a.label) === slug);
}

/**
 * Siegebreaker. Re-reads everything now; a pick that no longer holds returns `noop` and spends nothing. A Stride toward the target;
 * a target still not adjacent gets no Strike (the actions are spent, the Stride happened) and no stance. After the Strike, hit or
 * miss, the Gunslinger is Immobilized with the AC bonus. `core` = { strideByPosture, rollAndApplyStrikeAtVariant, getAgentTurnState,
 * strikeUsable, chebyshevSquares }.
 */
export async function executeSiegebreaker(combat, combatant, candidate, now, ctx, core) {
  const { target, noop } = ctx;
  const actor = combatant.actor;
  const weapon = siegebreakerWeapons(actor).find((w) => w.id === candidate.weaponId);
  if (!weapon) return noop;
  const strike = strikeOf(actor, weapon, candidate.weaponSlug, core);
  if (!strike) return noop;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const notes = [];
  await core.strideByPosture(combat, combatant, "approach", target);
  if (combatant.isDefeated) return { performed: true, attacks: 0, results: [], gmNote: `${now.item.name}: the Gunslinger was defeated during the Stride` };
  if (target.isDefeated || nearestSquares(combatant, target, gridSize, core.chebyshevSquares) > 1) { // #4441
    return { performed: true, attacks: 0, results: [{ targetId: target.id, text: `${now.item.name}: strode toward ${target.name ?? target.id} but did not end adjacent, so no Strike was made`, tone: "failure" }] };
  }
  const { mapIncrement } = core.getAgentTurnState(combat, combatant.id);
  const ran = await withToggle(actor, SIEGEBREAKER_TOGGLE, now.item, () => core.rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement, { strikeAction: strike }));
  if (ran === null) return { performed: true, attacks: 0, results: [], gmNote: `${now.item.name}: strode, but the extra damage could not be switched on, so no Strike was made` };
  const outcome = ran.outcome;
  if (outcome === null || outcome === undefined) return { performed: true, attacks: 0, results: [], gmNote: `${now.item.name}: strode, but no Strike could be made` };
  const texts = [`${weapon.name}: ${outcome}`];
  if (!combatant.isDefeated) {
    try {
      const parry = hasParry(weapon);
      await actor.createEmbeddedDocuments("Item", [siegebreakerEffectSource({ parry, initiative: combatant.initiative, item: now.item })]);
      texts.push(`Immobilized with a +${parry ? 2 : 1} circumstance bonus to AC until the start of your next turn`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #2284: Siegebreaker's stance effect failed:`, err?.message ?? err);
      notes.push(`${now.item.name}: apply Immobilized and a +1 circumstance bonus to AC (+2 with the parry trait) until the start of the Gunslinger's next turn by hand.`);
    }
  }
  notes.push(`${now.item.name}: the Strike ignores 10 points of the target's (or its shield's) Hardness, which only matters against objects and shields; a force that would move the Gunslinger needs a check against its class DC.`);
  return {
    performed: true,
    attacks: 1,
    strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
    results: [{ targetId: target.id, text: texts.join("; "), tone: hitTone(outcome) }],
    gmNote: notes.join("\n"),
  };
}

/**
 * Blast Tackle. The Athletics Grapple at the turn's multiple attack penalty (the module's own maneuver check); on a success or critical
 * success an immediate Strike with the required weapon at the next step of the penalty, with the feat's own 3d6 precision dice switched
 * on. A failed Grapple ends the activity. `core` = { executeManeuverCandidate, rollAndApplyStrikeAtVariant, getAgentTurnState,
 * strikeUsable, chebyshevSquares }.
 */
export async function executeBlastTackle(combat, combatant, candidate, now, ctx, core) {
  const { target, noop } = ctx;
  const actor = combatant.actor;
  const weapon = siegebreakerWeapons(actor).find((w) => w.id === candidate.weaponId);
  if (!weapon) return noop;
  const strike = strikeOf(actor, weapon, candidate.weaponSlug, core);
  if (!strike) return noop;
  const gridSize = combat.scene?.grid?.size ?? 100;
  if (nearestSquares(combatant, target, gridSize, core.chebyshevSquares) > 1) return noop; // #4441
  const grapple = await core.executeManeuverCandidate(combat, combatant, { slug: "grapple", targetId: target.id, skill: "athletics" });
  if (!grapple) return noop;
  const notes = [`${now.item.name}: a hand is released to Grapple when the weapon is held in both hands (hands are not tracked).`];
  if (grapple.gmNote) notes.push(grapple.gmNote);
  const grappleText = `Grapple: ${grapple.outcome ?? "no check result"}${grapple.text ? ` (${grapple.text})` : ""}`;
  if (!HIT.has(grapple.outcome) || combatant.isDefeated || target.isDefeated) {
    return { performed: true, attacks: 1, results: [{ targetId: target.id, text: `${grappleText}; no Strike`, tone: "failure" }], gmNote: notes.join("\n") };
  }
  const { mapIncrement } = core.getAgentTurnState(combat, combatant.id);
  const ran = await withToggle(actor, BLAST_TACKLE_TOGGLE, now.item, () => core.rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement + 1, { strikeAction: strike }));
  const outcome = ran?.outcome ?? null;
  if (outcome === null || outcome === undefined) {
    notes.push(`${now.item.name}: the Grapple succeeded but no Strike could be made.`);
    return { performed: true, attacks: 1, results: [{ targetId: target.id, text: `${grappleText}; no Strike`, tone: "failure" }], gmNote: notes.join("\n") };
  }
  return {
    performed: true,
    attacks: 2,
    strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
    results: [{ targetId: target.id, text: `${grappleText}; ${weapon.name}: ${outcome}`, tone: hitTone(outcome) }],
    gmNote: notes.join("\n"),
  };
}
