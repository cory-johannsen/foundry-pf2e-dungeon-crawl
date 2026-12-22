/**
 * #3458: TEST/VERIFICATION entry point (`module.api.runHazardTurn`): plays one hazard combatant's turn on a scratch combat held by `holdAi`,
 * so the ops-verifier can check hazard routines (#3446-#3452) live. It runs the production `playHazardTurn` unchanged; nothing in real play
 * calls this file. The guards run first and a refusal throws before anything is read or written: GM only, the combat's scene flagged `holdAi`,
 * not a real-play scene, the chosen combatant a hazard combatant, and no other call in flight. Returns plain JSON for the REST relay.
 */
import { aiTurnsHeld } from "./scratch-hold-ai.mjs";
import { isRealPlayScene } from "./scratch-rewards.mjs";
import { playHazardTurn } from "./hazard-turn-runtime.mjs";
import { isHazardCombatant, routineFor, routineTargets } from "./hazard-turn.mjs";

const activeGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false; // as scratch-hold-ai.mjs / combat-primitives isActiveGmClient

let inFlight = false;

const listOf = (c) => Array.from(c?.contents ?? c ?? []);

/** Throws ("holdAi: ... refusing ...") unless `combat` is a held scratch combat and `combatant` a hazard combatant on it. Touches nothing. */
export function assertScratchHazardTurn(combat, combatant) {
  const where = `scene "${combat?.scene?.name ?? combat?.scene?.id ?? "?"}"`;
  if (!aiTurnsHeld(combat)) throw new Error(`holdAi: ${where} is not flagged holdAi; refusing to run a hazard turn, nothing run`);
  if (isRealPlayScene(combat.scene)) throw new Error(`holdAi: ${where} is a real-play scene (encounter scene or dungeon run); refusing to run a hazard turn, nothing run`);
  if (!combatant || !isHazardCombatant(combatant)) throw new Error(`holdAi: ${combatant?.name ?? "the current combatant"} is not a hazard combatant; refusing to run a hazard turn, nothing run`);
}

const messageIdsNow = () => listOf(globalThis.game?.messages).map((m) => m.id);

/**
 * `{ ok, ran, reason, row, steps, hazard: { name, hp, id }, targets: [{ name, id }], messages, round, turn }`. `ran` / `reason` are
 * `hazardTurn`'s own result; `row` the matched routine row's `{ name, descriptionHash }` or null; `steps` its step count; `targets` the creatures
 * its steps name, read BEFORE the turn (the turn moves things); `messages` the ids of chat messages created during the call.
 */
export async function runHazardTurn(combatId, opts = {}, deps = {}) {
  const d = { isGm: activeGm, getCombat: (id) => globalThis.game?.combats?.get?.(id), play: playHazardTurn, messageIds: messageIdsNow, ...deps };
  if (!d.isGm()) throw new Error("holdAi: runHazardTurn is GM only; refusing, nothing run");
  const combat = d.getCombat(combatId ?? globalThis.game?.combat?.id);
  if (!combat) throw new Error(`holdAi: no combat "${combatId}"; refusing, nothing run`);
  let combatant = combat.combatant;
  if (opts?.combatantId) {
    combatant = listOf(combat.combatants).find((c) => c.id === opts.combatantId);
    if (!combatant) throw new Error(`holdAi: no combatant "${opts.combatantId}" in this combat; refusing, nothing run`);
  }
  assertScratchHazardTurn(combat, combatant);
  if (inFlight) throw new Error("holdAi: a hazard turn is already running; refusing a second call, nothing run");
  inFlight = true;
  try {
    const found = routineFor(combatant.actor);
    const seen = new Map();
    for (const step of found?.steps ?? []) {
      let named = [];
      try {
        named = routineTargets(combat, combatant, step.targets) ?? []; // read-only; a scene with no room for a hazardArea step names none
      } catch {
        named = [];
      }
      for (const t of named) if (!seen.has(t.id)) seen.set(t.id, { name: t.name ?? t.actor?.name ?? null, id: t.id });
    }
    const before = new Set(d.messageIds());
    const result = await d.play(combat, combatant);
    const hp = combatant.actor?.system?.attributes?.hp?.value;
    return {
      ok: true,
      ran: result?.ran === true,
      reason: result?.reason ?? null,
      row: found ? { name: found.name, descriptionHash: found.descriptionHash } : null,
      steps: found?.steps?.length ?? 0,
      hazard: { name: combatant.actor?.name ?? combatant.name ?? null, hp: Number.isFinite(hp) ? hp : null, id: combatant.id },
      targets: [...seen.values()],
      messages: d.messageIds().filter((id) => !before.has(id)),
      round: combat.round ?? null,
      turn: combat.turn ?? null,
    };
  } finally {
    inFlight = false;
  }
}
