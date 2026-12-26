/**
 * #3256: AI flyers land, hover and fall.
 *
 * PF2e Fly (pf2e 8.7.2 `actions/basic/fly`): "If you Fly to the ground, you don't take falling damage. You can use an
 * action to Fly 0 feet to hover in place. If you're airborne at the end of your turn and didn't use a Fly action this
 * round, you fall." The module has one fly height (`FLY_ELEVATION_FT`, 10 ft: no real altitude is tracked), so the fall
 * is 5 bludgeoning and Prone (`fallDamage`).
 *
 * A per-turn `flewTurn` actor flag (`{ round, turn }`, the shape of Glide's `glidedTurn`) is set by every executed
 * fly-mode move (`setMoverElevation` calls `markFlew`), by the take-off, and by Hover and Land. At the end of the turn
 * (`pf2e.endTurn`, active GM only) `flyerFallAtEndOfTurn` drops an airborne creature that has no valid record. A
 * creature with the reviewed Glide keeps `combat-glide.mjs`'s own rule (Glide is not Fly), one that is a reviewed
 * "stays aloft by its own text" exception is skipped, and a player-controlled flyer is only whispered about: the module
 * does not see a player's Fly actions, so it never damages one on a guess.
 *
 * The landing on a creature below is `carry-landing.mjs`'s (DC 15 Reflex, by-degree damage); water softens the fall as
 * it does there. Hover and Land are one-action candidates offered to an airborne NPC flyer that has not flown this turn.
 *
 * Imports no combat code (#2388): `combat-leaves-2.mjs` imports `markFlew` from here. The collaborators come in as
 * `core`: applyFallToCombatant(combat, target, fall), postNote(text), rollSave(combat, faller, occupant, "reflex", dc),
 * isPlayerControlled(combatant), moverSpeedsOf(actor) and hoverPreferred(combat, combatant, { actionsRemaining, targets }).
 */
import { fallDamage, fallPhrase } from "./area-move.mjs";
import { catFallReduction } from "./cat-fall.mjs";
import { landingOccupant, landOnCreature, softLandingReduction, landingKinds } from "./carry-landing.mjs";
import { glideItemOf, glideFlagValid } from "./npc-glide.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517
import { placeToken } from "./scripted-move.mjs"; // #3820

const MODULE_ID = "pf2e-dungeon-crawl";

export const FLEW_FLAG = "flewTurn";

/**
 * The reviewed NPCs that stay aloft by their own text: `{ name, descriptionHash, reason }` per creature item that says
 * so. The pf2e 8.7.2 audit (tests/fixtures/flyer-stays-aloft-audit.json) found none: no flyer's text overrides the Fly
 * action's fall, so the list is empty and the fall applies to every flyer.
 */
export const STAYS_ALOFT = Object.freeze([]);

const tokenDocOf = (token) => token?.document ?? token;
export const elevationOf = (token) => { // #3614: mount-fall.mjs reads it too
  const n = Number(tokenDocOf(token)?.elevation);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Whether `actor` holds an item listed in `STAYS_ALOFT` (name and description hash both match). */
export function staysAloft(actor, table = STAYS_ALOFT) {
  if (!table.length) return false;
  try {
    return Array.from(actor?.items ?? []).some((i) => table.some((e) => e.name === i?.name && e.descriptionHash === descriptionHash(i?.system?.description?.value)));
  } catch {
    return false;
  }
}

/** #3643: the Fly to the ground itself: the token's elevation to 0 (a teleport write, never a wall-constrained update). False, with a warning, when the write throws. */
export async function landToken(combatant) {
  try {
    await placeToken(tokenDocOf(combatant?.token), { elevation: 0 });
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3256: landing ${combatant?.name} failed:`, err?.message ?? err);
    return false;
  }
}

/** Records that `actor` used a Fly action this turn. Never throws. */
export async function markFlew(actor, combat) {
  try {
    await actor?.setFlag?.(MODULE_ID, FLEW_FLAG, { round: combat?.round, turn: combat?.turn });
  } catch (err) {
    console.warn(`${MODULE_ID} | #3256: recording ${actor?.name}'s Fly failed:`, err?.message ?? err);
  }
}

/** Whether the record names the turn in progress (a Fly this very turn). */
function flewThisTurn(flag, combat) {
  return !!flag && typeof flag === "object" && flag.round === combat?.round && flag.turn === combat?.turn;
}

/**
 * #3614: the fall itself, extracted from `flyerFallAtEndOfTurn` so the Marvelous Mount's rank-5 rule can reuse it: the cat and soft-landing
 * reductions, the damage, the elevation-0 update, the Prone fall through `core.applyFallToCombatant`, the landing on a creature below and one
 * GM card. `why` is the card's reason, read as "<name> <why> and falls ...". The caller decides that the creature falls and wraps the call
 * in its own try/catch; each step inside reports its own failure on the card.
 */
export async function dropFlyer(combat, combatant, core, { why }) {
  const actor = combatant?.actor;
  const token = combatant?.token;
  const elevation = elevationOf(token);
  const name = combatant.name ?? actor.name ?? "A creature";
  const cat = catFallReduction(actor);
  const soft = softLandingReduction(landingKinds(combat?.scene, token, 0));
  const adjust = { reduction: cat.reduction + soft, landsOnFeet: cat.landsOnFeet };
  const fall = fallDamage(elevation, adjust);
  const notes = [];
  try {
    await placeToken(tokenDocOf(token), { elevation: 0 });
  } catch (err) {
    console.warn(`${MODULE_ID} | #3256: landing ${name} failed:`, err?.message ?? err);
    notes.push(`set ${name}'s token elevation to 0 by hand`);
  }
  let tail = ": no damage.";
  if (fall.damage) {
    try {
      await core.applyFallToCombatant(combat, combatant, fall);
      tail = `: ${fall.damage} bludgeoning damage and lands Prone.`;
    } catch (err) {
      console.warn(`${MODULE_ID} | #3256: applying ${name}'s fall failed:`, err?.message ?? err);
      tail = ` (${fall.damage} bludgeoning damage and Prone) -- resolve by hand.`;
    }
    const occupant = landingOccupant(combat, combatant, null, 0);
    if (occupant) {
      try {
        await landOnCreature(combat, combatant, occupant, fall, { rollSave: core.rollSave, applyDamage: core.applyFallToCombatant });
      } catch (err) {
        console.warn(`${MODULE_ID} | #3256: landing on ${occupant.name} failed:`, err?.message ?? err);
        notes.push(`${name} lands on ${occupant.name}: DC 15 Reflex save, damage by degree -- resolve by hand`);
      }
    }
  }
  const reason = soft ? `${fallPhrase(elevation, adjust)} (water)` : fallPhrase(elevation, adjust);
  await core.postNote(`${name} ${why} and ${reason}${tail}${notes.length ? ` ${notes.join("; ")}.` : ""}`);
}

/**
 * The end of `combatant`'s turn: an airborne creature with no Fly record falls to the ground. The record is consumed
 * whatever happens, so the next turn starts clean. Never throws.
 */
export async function flyerFallAtEndOfTurn(combatant, combat, core) {
  try {
    const actor = combatant?.actor;
    const token = combatant?.token;
    if (!actor || !token) return;
    const flag = actor.getFlag?.(MODULE_ID, FLEW_FLAG);
    if (flag !== undefined) {
      try {
        await clearFlag(actor, MODULE_ID, FLEW_FLAG);
      } catch (err) {
        console.warn(`${MODULE_ID} | #3256: clearing ${combatant.name}'s Fly record failed:`, err?.message ?? err);
      }
    }
    const elevation = elevationOf(token);
    if (elevation <= 0) return;
    if (glideItemOf(actor) || staysAloft(actor)) return; // Glide has its own rule; an audited exception never falls
    if (glideFlagValid(flag, combat?.round)) return; // flew this turn (or the hook saw the advanced round)
    const name = combatant.name ?? actor.name ?? "A creature";
    if (core.isPlayerControlled?.(combatant)) {
      await core.postNote(`${name} is airborne at the end of its turn with no Fly action this round: by the Fly action it falls (${elevation} ft). Resolve it by hand.`);
      return;
    }
    await dropFlyer(combat, combatant, core, { why: "did not use a Fly action this round" });
  } catch (err) {
    console.error(`${MODULE_ID} | #3256: the end-of-turn flyer check failed:`, err?.message ?? err);
  }
}

/**
 * The Hover or Land candidate for `combatant` (a stride-typed, posture `hover` / `land`, one action, no target), or null.
 * Offered only to an airborne NPC flyer with a fly Speed that has not used a Fly action this turn and has an action
 * left, and not to a Glide creature or an audited exception. Policy: a flyer with a legal Powerful Dive from the air
 * hovers (`core.hoverPreferred`), any other lands. Reads only.
 */
export function hoverLandFor(combat, combatant, { actionsRemaining, targets = [] } = {}, core) {
  try {
    const actor = combatant?.actor;
    if (actor?.type !== "npc" || !combatant.token) return null;
    if (!(Number(actionsRemaining) >= 1) || elevationOf(combatant.token) <= 0) return null;
    if (!((core.moverSpeedsOf(actor).fly ?? 0) > 0)) return null;
    if (glideItemOf(actor) || staysAloft(actor)) return null;
    if (flewThisTurn(actor.getFlag?.(MODULE_ID, FLEW_FLAG), combat)) return null;
    return core.hoverPreferred(combat, combatant, { actionsRemaining, targets })
      ? { id: "fly:hover", type: "stride", posture: "hover", targetId: null, cost: 1, summary: "Hover in place (Fly 0 feet)" }
      : { id: "fly:land", type: "stride", posture: "land", targetId: null, cost: 1, summary: "Land (Fly to the ground, no fall damage)" };
  } catch (err) {
    console.error(`${MODULE_ID} | #3256: the hover/land check failed:`, err?.message ?? err);
    return null;
  }
}

/**
 * Executes Hover or Land. Everything is re-read now: a creature no longer airborne, or one that already flew this turn,
 * does nothing and costs nothing. Hover only records the Fly; Land writes elevation 0 (no damage) and records it.
 * `{ performed, text }`; the caller charges the action only when `performed`.
 */
export async function executeHoverOrLand(combat, combatant, candidate, core) {
  const noop = (text) => ({ performed: false, skipped: text, text });
  const actor = combatant?.actor;
  const token = combatant?.token;
  if (!actor || !token) return noop("no actor");
  if (elevationOf(token) <= 0) return noop("not airborne");
  if (flewThisTurn(actor.getFlag?.(MODULE_ID, FLEW_FLAG), combat)) return noop("already flew this turn");
  if (!((core.moverSpeedsOf(actor).fly ?? 0) > 0)) return noop("no fly Speed");
  const land = candidate?.posture === "land";
  if (land) {
    if (!(await landToken(combatant))) return noop("could not land");
  }
  await markFlew(actor, combat);
  return { performed: true, text: land ? "lands (Fly to the ground, no fall damage)" : "hovers in place (Fly 0 feet)" };
}
