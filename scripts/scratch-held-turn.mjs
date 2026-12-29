/**
 * #4192: TEST/VERIFICATION entry point `module.api.readHeldTurn(combatId, combatantId?, opts?)`: shows what a dancing AI creature did at the start of its held turn on a scratch
 * combat (#3450's verification). READ-ONLY by default: no write, no roll, no chat message, no agent-service call. The guards run first and a refusal throws before anything is
 * read: GM only, the combat's scene flagged `holdAi`, named "zz...", and not real play (the #3458 guard, `assertScratchHeldCombat`). `forced` and `strides` come from the
 * forced-action record (`spent.strides`, written by `spendDancingActions`), `actionsRemaining` from the turn state. `opts.includePending: true` also builds the held pending turn
 * (`pending`): that call is the production `getPendingAgentTurn`, which on a held combat stores the turn's vocabulary picks and may record NPC firearm models, so it is NOT read-only
 * and is off by default: with it, THIS CALL WRITES module flags on the scratch combat (the turn state's `maneuverPicks` and `offeredKeys`, and the NPC firearm models); the verifier asks the owner first.
 * The scratch guard (held, `zz`, not real play: `assertScratchHeldCombat`, run first for BOTH modes), not the `module.api` namespace, is what protects it. A leaf: the combat core arrives in `deps`; `game` is read inside calls only.
 */
import { assertScratchHeldCombat } from "./scratch-hazard-turn.mjs";
import { readForcedActions } from "./forced-actions.mjs";

const activeGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false;
const listOf = (c) => Array.from(c?.contents ?? c ?? []);

const feetBetween = (from, to, grid) => {
  if (!from || !to || !(grid?.size > 0)) return null;
  const squares = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) / grid.size;
  return Math.round(squares * (Number(grid.distance) || 5) * 100) / 100;
};

/**
 * `{ ok, combatant: { id, name }, round, turn, forced, strides, actionsRemaining, pending? }`. `forced = { count, fraction, spentStamp, spent, used }` or null (not dancing); `strides`
 * `[{ result, from, to, feet }]` (`feet` null when a position is unknown); `actionsRemaining` null when there is no turn state; `pending` only with `opts.includePending`.
 * `deps = { isGm, getCombat, getTurnState(combat, combatantId), getPending(combat) }`.
 */
export async function readHeldTurn(combatId, combatantId = undefined, opts = {}, deps = {}) {
  const d = { isGm: activeGm, getCombat: (id) => globalThis.game?.combats?.get?.(id), getTurnState: null, getPending: null, ...deps };
  if (!d.isGm()) throw new Error("holdAi: readHeldTurn is GM only; refusing, nothing read");
  const combat = d.getCombat(combatId ?? globalThis.game?.combat?.id);
  if (!combat) throw new Error(`holdAi: no combat "${combatId}"; refusing, nothing read`);
  assertScratchHeldCombat(combat, "read a held turn", { requireZz: true });
  let combatant = combat.combatant;
  if (combatantId) {
    combatant = listOf(combat.combatants).find((c) => c.id === combatantId);
    if (!combatant) throw new Error(`holdAi: no combatant "${combatantId}" in this combat; refusing, nothing read`);
  }
  if (!combatant) throw new Error("holdAi: the combat has no current combatant; refusing, nothing read");
  const rec = readForcedActions(combatant.actor);
  const grid = combat.scene?.grid;
  const forced = rec ? { count: rec.count, fraction: rec.fraction, spentStamp: rec.spent?.stamp ?? null, spent: Number(rec.spent?.spent) || 0, used: Number(rec.spent?.used) || 0 } : null;
  const strides = (rec?.spent?.strides ?? []).map((s) => ({ result: s.result, from: s.from ?? null, to: s.to ?? null, feet: s.result === "no-opponent" || s.result === "no-land-speed" ? 0 : feetBetween(s.from, s.to, grid) }));
  const state = d.getTurnState ? d.getTurnState(combat, combatant.id) : null;
  const out = {
    ok: true,
    combatant: { id: combatant.id, name: combatant.name ?? combatant.actor?.name ?? null },
    round: combat.round ?? null,
    turn: combat.turn ?? null,
    forced,
    strides,
    actionsRemaining: Number.isFinite(state?.actionsRemaining) ? state.actionsRemaining : null,
  };
  if (opts?.includePending === true && d.getPending) {
    const pending = await d.getPending(combat);
    const candidates = Array.isArray(pending?.candidates) ? pending.candidates : [];
    out.pending = { candidateCount: candidates.length, candidates: candidates.map((c) => ({ type: c.type ?? c.kind ?? null, slug: c.slug ?? null, targetId: c.targetId ?? null })) };
  }
  return out;
}
