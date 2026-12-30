/**
 * #4284: TEST/VERIFICATION entry point (`module.api.testing.playHeuristicTurn(combatId, { combatantId?, delayMs? })`): plays the production no-AI-service fallback turn
 * (`playHeuristicTurn`, #3531) once for the current combatant of a held scratch combat, so the ops-verifier can drive the thrall filter without writing the Agent Service URL
 * setting. It runs the production function unchanged (injected as `deps.play`); nothing in real play calls this file. Every guard runs BEFORE anything is read or written and a
 * refusal throws ("holdAi: ... refusing ..., nothing run"): the active GM client, a held `zz` scratch combat that is not real play, the combat's CURRENT combatant (a given
 * `combatantId` must equal it), an actor recorded in the scene's `scratch.actorIds` that is no character, Party member or player-owned actor, and no other call in flight.
 * It never reads or writes a setting. Returns plain JSON for the REST relay. A leaf: imports the scratch guards and the refusal-note marker only; reads `game` inside calls.
 */
import { assertScratchHeldCombat } from "./scratch-hazard-turn.mjs";
import { THRALL_REFUSED_MARKER } from "./controlled-creature.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const REFUSAL_MARKER = THRALL_REFUSED_MARKER;
export const MAX_ACTIONS = 6;
export const MAX_DELAY_MS = 2000;
const OUTCOME_CAP = 80;

const activeGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false;
const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};
const refuse = (why) => new Error(`holdAi: ${why}; refusing to play a heuristic turn, nothing run`);

/** An integer 0-2000, or undefined (absent or not a finite number: the production pace stays). */
function clampDelay(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  return Math.min(MAX_DELAY_MS, Math.max(0, Math.trunc(v)));
}

/** A short string for one action's result: a string as is, a skipped result "skipped: why", else its degree/outcome, else "done". */
function outcomeOf(result) {
  let out = "done";
  if (typeof result === "string") out = result;
  else if (result && typeof result === "object") {
    if (result.skipped) out = `skipped: ${String(result.skipped)}`;
    else out = String(result.degree ?? result.outcome ?? result.degreeOfSuccess ?? "done");
  }
  return out.slice(0, OUTCOME_CAP);
}

const positionOf = (combatant) => {
  const t = combatant?.token;
  return Number.isFinite(t?.x) && Number.isFinite(t?.y) ? { x: t.x, y: t.y } : null;
};

const scratchActorIds = (scene) => {
  const rec = scene?.getFlag?.(MODULE_ID, "scratch") ?? scene?.flags?.[MODULE_ID]?.scratch;
  return Array.isArray(rec?.actorIds) ? rec.actorIds : [];
};

/** `deps = { isGm, getCombat, play, messages }`: `play` is the production `playHeuristicTurn`; `messages()` lists chat messages `{ id, content }` (defaults read `game`). */
export function createHeuristicTurnApi(deps = {}) {
  let inFlight = false;
  return {
    async playHeuristicTurn(combatId, opts = {}) {
      const isGm = deps.isGm ?? activeGm;
      const getCombat = deps.getCombat ?? ((id) => globalThis.game?.combats?.get?.(id));
      const messagesNow = deps.messages ?? (() => listOf(globalThis.game?.messages));
      if (!isGm()) throw refuse("playHeuristicTurn is GM only");
      const combat = getCombat(combatId ?? globalThis.game?.combat?.id);
      if (!combat) throw refuse(`no combat "${combatId}"`);
      assertScratchHeldCombat(combat, "play a heuristic turn", { requireZz: true });
      const combatant = combat.combatant;
      if (!combatant) throw refuse("the combat has no current combatant");
      if (opts?.combatantId && opts.combatantId !== combatant.id) throw refuse(`"${opts.combatantId}" is not the current combatant`);
      const actor = combatant.actor;
      if (!actor || actor.type === "character" || actor.type === "party") throw refuse("the current combatant is a character or a Party member");
      if (actor.hasPlayerOwner) throw refuse("the current combatant's actor is player-owned");
      if (!scratchActorIds(combat.scene).includes(actor.id)) throw refuse("the current combatant's actor is not recorded in this scratch scene's scratch.actorIds");
      if (inFlight) throw refuse("a heuristic turn is already running (a second call)");
      inFlight = true;
      try {
        const before = { round: combat.round ?? null, turn: combat.turn ?? null, position: positionOf(combatant) };
        const seen = new Set(messagesNow().map((m) => m.id));
        const actions = [];
        const onAction = async (candidate, result) => {
          if (actions.length >= MAX_ACTIONS) return;
          actions.push({ type: String(candidate?.type ?? "?"), summary: String(candidate?.summary ?? ""), outcome: outcomeOf(result) });
        };
        const delayMs = clampDelay(opts?.delayMs);
        await deps.play(combat, combatant, { ...(delayMs === undefined ? {} : { delayMs }), onAction });
        const created = messagesNow().filter((m) => !seen.has(m.id));
        return {
          ok: true,
          ran: true,
          combatant: { id: combatant.id, name: combatant.name ?? actor.name ?? null },
          before,
          after: { round: combat.round ?? null, turn: combat.turn ?? null, position: positionOf(combatant) },
          actions,
          refused: created.some((m) => typeof m.content === "string" && m.content.includes(REFUSAL_MARKER)),
          messages: created.map((m) => m.id),
          round: combat.round ?? null,
          turn: combat.turn ?? null,
        };
      } finally {
        inFlight = false;
      }
    },
  };
}
