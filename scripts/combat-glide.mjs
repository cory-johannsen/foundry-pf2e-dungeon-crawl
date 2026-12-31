/**
 * #2316: the AI Desmohund's Glide (1 action: up to 30 ft forward, 5 ft lower) and Flying Leap (2 actions: Leap 10 ft
 * up, then Glide). The table, the elevation arithmetic and the offer rule are npc-glide.mjs; this is the Foundry
 * side: the offer entries and the executor, which writes the token's elevation and the per-turn `glidedTurn` flag.
 *
 * Lives outside dungeon-combat.mjs (#2388): the collaborators that still live there come in as `core`, so this
 * module never imports the core. `core`: detectableOpponents(combat, combatant), chebyshevSquares(a, b, gridSize),
 * pf2eDistanceFeet(a, b, gridSize, gridFeet), planStrideToward(combat, combatant, foe, squares, { maxFeet }) (a
 * failure string or a plan), stepToward(combat, combatant, foe, squares, { maxFeet }) and postNpcSelfUsage(item).
 *
 * `glideFallAtEndOfTurn` also needs applyFallToCombatant(combat, combatant, fall) and postNote(text) in `core`.
 *
 * The Glide's forward movement is the module's own Stride planning and walking, capped at the entry's 30 ft (and, as
 * for any Stride, at the creature's land Speed); the Flying Leap's rise is vertical only, "Leaps 10 feet into the
 * air", the horizontal part being the Glide.
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { glideEntryFor, glideBlocked, glideOffer, planGlide, mustFall, glideItemOf, GLIDED_FLAG } from "./npc-glide.mjs";
import { fallDamage } from "./area-move.mjs";
import { catFallReduction } from "./cat-fall.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517
import { placeToken } from "./scripted-move.mjs"; // #3820

const MODULE_ID = "pf2e-dungeon-crawl";

/** What `stepToward` returns when it made no move (anything else it returns moved the token). */
const MOVED = new Set(["moved", "disrupted"]);

const feet = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const tokenDocOf = (token) => token?.document ?? token;
/** The token's elevation in feet (0 for the ground and for anything unreadable). */
const elevationOf = (token) => feet(tokenDocOf(token)?.elevation);
const slugOf = (item) =>
  item.slug || String(item.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || item.id;

/**
 * Re-resolves, now, what `item` would do for `combatant`: `{ entry, foe, squares, foeFeet }` or null (not a reviewed
 * Glide item, the creature cannot move, no foe, no forward cell, or Flying Leap with the foe within a Stride).
 */
function resolveLive(combat, combatant, item, core) {
  const entry = glideEntryFor(item);
  if (!entry || glideBlocked(combatant?.actor) || !combatant?.token) return null;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  let foe = null;
  let squares = Infinity;
  for (const o of core.detectableOpponents(combat, combatant) ?? []) {
    if (!o?.token || o.isDefeated) continue;
    const d = nearestSquares(combatant, o, gridSize, core.chebyshevSquares); // #4441
    if (d < squares) {
      foe = o;
      squares = d;
    }
  }
  if (!foe) return null;
  const plan = core.planStrideToward(combat, combatant, foe, squares, { maxFeet: entry.glideFeet });
  const speedFeet = combatant.actor?.system?.movement?.speeds?.land?.value ?? combatant.actor?.system?.attributes?.speed?.value ?? 0;
  const foeFeet = nearestSquares(combatant, foe, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)); // #4441
  if (!glideOffer({ ability: entry.ability, hasForwardCell: typeof plan !== "string" && !!plan, foeFeet, speedFeet })) return null;
  return { entry, foe, squares, foeFeet };
}

/** The npcSelf vocabulary entries `item` offers `combatant` (none, or one), for computeNpcSelfEntries. */
export function glideEntries(combat, combatant, item, actionsRemaining, core) {
  try {
    const live = resolveLive(combat, combatant, item, core);
    if (!live || live.entry.cost > actionsRemaining) return [];
    const { entry, foe } = live;
    const foeName = foe.name ?? foe.actor?.name ?? foe.id;
    const glide = `glide up to ${entry.glideFeet} ft toward ${foeName}, sinking ${entry.descendFeet} ft`;
    return [{
      itemId: item.id, slug: slugOf(item), name: item.name, family: entry.ability, cost: entry.cost, traits: [],
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId: null, affectedIds: [],
      summary: entry.ability === "flyingLeap"
        ? `${item.name} (${entry.cost} actions): leap ${entry.leapUpFeet} ft up, then ${glide}`
        : `${item.name} (${entry.cost} action): ${glide}`,
    }];
  } catch (err) {
    console.warn(`${MODULE_ID} | #2316: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * Runs a Glide or Flying Leap: everything is re-read now, a use that no longer holds returns `{ performed: false }`
 * and changes nothing. The rise is written first (so the walk happens aloft), the Stride toward the foe walks, then
 * the elevation is lowered; a move that cannot be made undoes the rise. The `glidedTurn` flag then records the Glide.
 */
export async function executeGlide(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  const live = resolveLive(combat, combatant, item, core);
  if (!live || (candidate?.family && candidate.family !== live.entry.ability)) return noop;
  const { entry, foe, squares } = live;
  const token = combatant.token;
  const doc = tokenDocOf(token);
  const start = elevationOf(token);
  const { peak, elevation: end } = planGlide({ elevation: start, entry });
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const write = (elevation) => placeToken(doc, { elevation });
  try {
    if (peak !== start) await write(peak);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2316: raising ${combatant.name} failed:`, err?.message ?? err);
    return noop;
  }
  const from = { x: doc.x, y: doc.y, width: doc.width, height: doc.height };
  const moved = await core.stepToward(combat, combatant, foe, squares, { maxFeet: entry.glideFeet });
  if (!MOVED.has(moved)) {
    try {
      if (peak !== start) await write(start);
    } catch (err) {
      console.warn(`${MODULE_ID} | #2316: undoing ${combatant.name}'s rise failed:`, err?.message ?? err);
    }
    return noop;
  }
  const notes = [];
  try {
    if (end !== elevationOf(token)) await write(end);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2316: lowering ${combatant.name} failed:`, err?.message ?? err);
    notes.push(`${item.name}: set ${combatant.name}'s token elevation to ${end} ft by hand.`);
  }
  try {
    await combatant.actor.setFlag(MODULE_ID, GLIDED_FLAG, { round: combat.round, turn: combat.turn });
  } catch (err) {
    console.warn(`${MODULE_ID} | #2316: recording ${combatant.name}'s Glide failed:`, err?.message ?? err);
    notes.push(`${item.name}: ${combatant.name} may fall at the end of its turn; the Glide could not be recorded.`);
  }
  try {
    await core.postNpcSelfUsage(item);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2316: the usage card failed:`, err?.message ?? err);
  }
  const travelled = Math.round(core.pf2eDistanceFeet(from, doc, gridSize, gridFeet));
  const up = entry.ability === "flyingLeap" ? `leaps ${entry.leapUpFeet} ft up, then ` : "";
  return {
    performed: true,
    attacks: 0,
    text: `${item.name}: ${up}glides ${travelled} ft toward ${foe.name ?? foe.id}, elevation ${start} ft to ${end} ft${moved === "disrupted" ? "; movement disrupted" : ""}`,
    tone: "success",
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}

/**
 * The end of `combatant`'s turn (module.mjs's `pf2e.endTurn` hook, active GM only): a creature with the reviewed Glide
 * that is above the ground and did not Glide this turn falls to elevation 0. The fall is `fallDamage` with the Glide
 * text's feet plus Cat Fall's (#2592): from 5 or 10 ft no damage and no Prone. The Glide record is consumed whatever
 * happens, so the next turn starts clean. Only a creature holding the reviewed Glide is touched (other fliers are
 * not). Never throws.
 */
export async function glideFallAtEndOfTurn(combatant, combat, core) {
  try {
    const actor = combatant?.actor;
    const token = combatant?.token;
    if (!actor || !token) return;
    const glide = glideItemOf(actor);
    if (!glide) return;
    const flag = actor.getFlag?.(MODULE_ID, GLIDED_FLAG);
    const elevation = elevationOf(token);
    const falls = mustFall({ elevation, flag, round: combat?.round });
    if (flag !== undefined) {
      try {
        await clearFlag(actor, MODULE_ID, GLIDED_FLAG);
      } catch (err) {
        console.warn(`${MODULE_ID} | #2316: clearing ${combatant.name}'s Glide record failed:`, err?.message ?? err);
      }
    }
    if (!falls) return;
    const name = combatant.name ?? actor.name ?? "A creature";
    const glideFeet = glide.entry.fallReductionFeet ?? 0;
    const cat = catFallReduction(actor);
    const adjust = { reduction: glideFeet + cat.reduction, landsOnFeet: cat.landsOnFeet };
    const fall = fallDamage(elevation, adjust);
    const sources = [`Glide ${glideFeet} ft`, cat.reduction ? `Cat Fall ${cat.reduction} ft` : null].filter(Boolean).join(", ");
    const head = cat.landsOnFeet
      ? `${name} did not Glide this turn and falls ${elevation} ft but lands on its feet (Cat Fall)`
      : `${name} did not Glide this turn and falls ${elevation} ft, treated as ${Math.max(0, elevation - adjust.reduction)} ft (${sources})`;
    const notes = [];
    try {
      await placeToken(tokenDocOf(token), { elevation: 0 });
    } catch (err) {
      console.warn(`${MODULE_ID} | #2316: landing ${name} failed:`, err?.message ?? err);
      notes.push(`set ${name}'s token elevation to 0 by hand`);
    }
    let tail = ": no damage.";
    if (fall.damage) {
      try {
        await core.applyFallToCombatant(combat, combatant, fall);
        tail = `: ${fall.damage} bludgeoning damage and lands Prone.`;
      } catch (err) {
        console.warn(`${MODULE_ID} | #2316: applying ${name}'s fall failed:`, err?.message ?? err);
        tail = ` (${fall.damage} bludgeoning damage and Prone) -- resolve by hand.`;
      }
    }
    await core.postNote(`${head}${tail}${notes.length ? ` ${notes.join("; ")}.` : ""}`);
  } catch (err) {
    console.error(`${MODULE_ID} | #2316: the end-of-turn Glide check failed:`, err?.message ?? err);
  }
}
