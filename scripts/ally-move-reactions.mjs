/**
 * #3626: the `allyMoveEnd` reaction trigger and Sythi's Nervous Retreat (pfs-season-2-bestiary, The Saboteur 3-4 and 5-6, identical text):
 * "Trigger: An ally ends a move action adjacent to Sythi. Effect: Sythi hides behind his ally. He Steps to another square adjacent to the
 * triggering ally and gains a +2 circumstance bonus to his AC against the next attack that targets him. (Sythi only.)"
 * "Sythi" is a label on the Saboteur's statblock (no actor of that name exists), so the reactor is the Saboteur's own token.
 *
 * After a module-driven Stride ends, `offerAllyMoveEndReactions` collects the agent-controlled allies of the mover (not the mover) that are
 * adjacent to the mover's end square, hold an unused reaction and own a matching registry row, and runs them through `resolveReactions`.
 * Player-driven moves are not seen (as for `strideEnd`): the movers are the NPC's own allies. The Step reuses the Scuttle Away planner shape
 * (`groundWalkability` + `scuttleCandidates`, a Step being exactly one ordinary square) and walks with reactions suppressed. The +2 is a
 * module-built effect stamped for #3599's incoming-attack lifecycle, so it ends after the next attack that targets him. Never imports
 * dungeon-combat.mjs (#2388): the walker comes in as `core.walk` (`ALLY_MOVE_CORE`).
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { reactionItemsFor } from "./npc-reactions.mjs";
import { subjectMatches } from "./npc-reactions-death.mjs";
import { resolveReactions } from "./combat-leaves-3.mjs";
import { groundWalkability } from "./combat-leaves-4.mjs";
import { chebyshevSquares, combatantOpponents, getReactionUsed, markReactionUsed } from "./combat-leaves.mjs";
import { sameSideAs } from "./combat-primitives.mjs";
import { footprint } from "./placement.mjs";
import { scuttleCandidates, gapSquares } from "./ostovite-chariot.mjs";
import { loadIncomingEndsTable, stampIncomingEnds } from "./incoming-attack-lifecycle.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const NERVOUS_RETREAT_SLUG = "effect-sythi-nervous-retreat";
/** The module's own fixed description: #3599's table row pins this text (the pack has no effect item for this ability). */
export const NERVOUS_RETREAT_TEXT = "<p>+2 circumstance bonus to AC against the next attack that targets this creature.</p>";

/** Related "an ally ends a move adjacent to me" abilities found by the #3626 audit and deliberately not wired (none found in the reaction items). */
export const LEFT_OUT = Object.freeze([]);

/** The module-built `Effect: Sythi: Nervous Retreat` source for `reactorActorId`: one circumstance FlatModifier on AC, no expiry but the lifecycle. */
export function nervousRetreatEffectSource(reactorActorId) {
  return {
    name: "Effect: Sythi: Nervous Retreat",
    type: "effect",
    img: "systems/pf2e/icons/default-icons/action.svg",
    system: {
      slug: NERVOUS_RETREAT_SLUG,
      description: { value: NERVOUS_RETREAT_TEXT },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      rules: [{ key: "FlatModifier", selector: ["ac"], type: "circumstance", value: 2, label: "Sythi: Nervous Retreat" }],
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, endsWithCombat: true, nervousRetreat: { sourceActorId: reactorActorId ?? null } } },
  };
}

/**
 * Pure: the Step destination among `stepCandidates` (`[{ cell, mode: "step", steps }]`, in the planner's fixed (gy, gx) order) that is adjacent
 * to `allyFp` (a footprint `{ gx, gy, gw, gh }`), farthest from the nearest of `opponentFps`; ties go to the first. `fp` is the reactor's own
 * footprint size. Null when none qualifies.
 */
export function pickRetreatCell(stepCandidates, allyFp, opponentFps, fp = { gw: 1, gh: 1 }) {
  let best = null;
  let bestGap = -1;
  for (const cand of stepCandidates ?? []) {
    const mine = { gx: cand.cell.gx, gy: cand.cell.gy, gw: fp.gw ?? 1, gh: fp.gh ?? 1 };
    const toAlly = gapSquares(mine, allyFp);
    if (toAlly > 1) continue; // not adjacent to the triggering ally
    const gap = opponentFps.length ? Math.min(...opponentFps.map((o) => gapSquares(mine, o))) : 0;
    if (gap > bestGap) {
      best = cand;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * The Step `reactor` takes behind `ally`: `{ cell, mode: "step", steps }` or null (no free ordinary square within 5 feet that is adjacent to
 * the ally). Plans only: nothing moves. Never throws.
 */
export function nervousRetreatSquare(combat, reactor, ally) {
  try {
    if (!reactor?.token || !ally?.token || !(combat?.scene?.grid?.size > 0)) return null; // no grid: nothing is offered
    const { gridSize, gridDistanceFt, start, fp, walkable } = groundWalkability(combat, reactor);
    const { step } = scuttleCandidates({ origin: start, speedFeet: gridDistanceFt, gridDistanceFt, walkable });
    const opponents = combatantOpponents(combat, reactor).filter((o) => o.token && !o.isDefeated).map((o) => footprint(o.token, gridSize));
    return pickRetreatCell(step, footprint(ally.token, gridSize), opponents, fp);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3626: planning Nervous Retreat failed:`, err?.message ?? err);
    return null;
  }
}

/**
 * The options `[{ reactor, def, ctx: { item, ally } }]` for `mover` having just ended a move action: agent-controlled allies (not the mover) that
 * are standing, hold an unused reaction, are adjacent to the mover's end square, own a registry row for the trigger whose subject filter
 * accepts the mover, and have a Step to take. Never throws.
 */
export function allyMoveEndOptions(combat, mover, deps = {}) {
  const options = [];
  try {
    if (!mover?.token || mover.isDefeated) return options;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const plan = deps.plan ?? nervousRetreatSquare;
    for (const reactor of combat.combatants ?? []) {
      try {
        if (reactor.id === mover.id || reactor.isDefeated || !reactor.token || !reactor.actor) continue;
        if (!reactor.getFlag?.(MODULE_ID, "agentControlled")) continue;
        if (!sameSideAs(combat, reactor, mover)) continue;
        if (getReactionUsed(combat, reactor.id, combat.round)) continue;
        const squares = nearestSquares(reactor, mover, gridSize, chebyshevSquares); // the row's `within: "adjacent"` subject filter enforces it
        const rows = reactionItemsFor(reactor.actor).filter(({ def }) => def.triggers.includes("allyMoveEnd") && def.kind === "stepThenSelfEffect");
        for (const { def, item } of rows) {
          const facts = { isSelf: false, sameSide: true, subjectAlive: true, squares };
          if (!subjectMatches(def.subject, facts)) continue;
          if (!plan(combat, reactor, mover)) continue; // no free square: not offered, the slot stays available
          options.push({ reactor, def, ctx: { item, ally: mover } });
        }
      } catch (err) {
        console.warn(`${MODULE_ID} | #3626: skipping ${reactor?.name} as an ally-move reactor:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #3626: collecting ally-move reactions failed:`, err?.message ?? err);
  }
  return options;
}

/** Creates the effect on `reactor`, replacing a previous one (one +2 of a type applies anyway). Returns the created source or null. Never throws. */
export async function createNervousRetreatEffect(reactor, deps = {}) {
  try {
    await (deps.loadTable ?? loadIncomingEndsTable)();
    const actor = reactor.actor;
    const old = Array.from(actor.itemTypes?.effect ?? []).filter((e) => (e?.system?.slug ?? e?.slug) === NERVOUS_RETREAT_SLUG).map((e) => e.id);
    if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
    const source = stampIncomingEnds(nervousRetreatEffectSource(actor.id), actor.id);
    await actor.createEmbeddedDocuments("Item", [source]);
    return source;
  } catch (err) {
    console.error(`${MODULE_ID} | #3626: applying Nervous Retreat failed:`, err?.message ?? err);
    return null;
  }
}

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

/**
 * Runs one Nervous Retreat: re-plans the Step (the board may have changed since the offer; no square means nothing is spent), spends the
 * reaction, walks with no move-triggered reactions, then builds the effect. `deps` = `{ walk(combat, reactor, plan), plan?, markUsed?,
 * createEffect?, announce? }`. Never throws.
 */
export async function executeStepThenSelfEffect({ combat, reactor, ally }, deps = {}) {
  let plan = null;
  try {
    plan = await (deps.plan ?? nervousRetreatSquare)(combat, reactor, ally);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3626: planning Nervous Retreat failed:`, err?.message ?? err);
  }
  if (!plan) return { performed: false };
  await (deps.markUsed ?? markReactionUsed)(combat, reactor.id, combat.round);
  try {
    await deps.walk(combat, reactor, plan);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3626: Nervous Retreat's Step failed:`, err?.message ?? err);
    return { performed: true, moved: false, error: true };
  }
  const effect = await (deps.createEffect ?? createNervousRetreatEffect)(reactor, deps);
  try {
    await (deps.announce ?? ((r, a) => globalThis.ChatMessage?.create?.({ content: `<p>${esc(r.name)} hides behind ${esc(a.name)} (Nervous Retreat): a Step, and +2 circumstance AC against the next attack that targets it.</p>` })))(reactor, ally);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3626: announcing Nervous Retreat failed:`, err?.message ?? err);
  }
  return { performed: true, moved: true, cell: plan.cell, effect: effect !== null };
}

/** The trigger: `mover` (a combatant) just ended a module-driven move action. Never throws; returns what ran. */
export async function offerAllyMoveEndReactions(combat, mover, core = {}) {
  try {
    const options = allyMoveEndOptions(combat, mover, core);
    if (!options.length) return [];
    const execute = (chosen) => executeStepThenSelfEffect({ combat, reactor: chosen.reactor, ally: chosen.ctx.ally }, core);
    return await resolveReactions(combat, { trigger: "allyMoveEnd", mover, subject: mover, options }, execute);
  } catch (err) {
    console.error(`${MODULE_ID} | #3626: ally-move reactions failed:`, err?.message ?? err);
    return [];
  }
}
