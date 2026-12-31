/**
 * #4417: TEST/VERIFICATION entry points on `module.api.testing`, GM only, scratch only:
 *  - `runTurnHandlers(combatId, { combatantId, phase: "start" | "end" })` runs the production turn-start or turn-end handlers (the curated lists below) for ONE combatant of a held `zz`
 *    scratch combat WITHOUT advancing the turn or round: the handlers get a read-only VIEW of the combat that names the combatant as current (start) or previous (end);
 *  - `runAuraEntry(combatId, { tokenId, toCell: { col, row } })` runs the production aura-entry check as if the token moved to the cell: the entry function gets a VIEW of the token at that
 *    cell and the token's own position as "before"; no token position is written.
 *    `toCell` is in canvas-origin cells (`col * grid.size` pixels from the canvas origin, NOT the sceneRect): on a padded scene add the sceneRect offset (live, 0.25 padding: sceneRect
 *    7900,1400, so cell {6,6} did nothing and {85,20} = raw pixels 8500,2000 triggered the save). Production dungeon scenes have padding 0.
 * Every guard runs BEFORE anything else and a refusal throws ("holdAi: ... refusing ..., nothing run"): active GM, the combat exists, a held `zz` scratch combat that is not real play
 * (`assertScratchHeldCombat`), no real character, Party member or player-owned actor anywhere in the combat (a flagged zz clone, `isScratchPlayerActor`, is allowed), the combatant or
 * token is on this combat, a valid phase or a `toCell` of finite integers inside the scene, and one call at a time (a lock shared by both hooks).
 * Never called by `runTurnHandlers` (listed in EXCLUDED_HANDLERS, pinned against module.mjs's updateCombat handler by tests/scratch-turn-handlers-wiring.test.mjs): anything that could
 * resolve or end the combat, play an AI turn, or sweep the scene. A leaf: imports the two scratch modules only; every production function arrives through `deps` from module.mjs, so no
 * combat core is imported here (#2388). Reads `game` inside calls only.
 */
import { assertScratchHeldCombat, isScratchPlayerActor } from "./scratch-hazard-turn.mjs";
import { MAX_NOTES, listOf, textLines, isWhisper } from "./scratch-run-candidate.mjs";

/** Turn-start handlers run for phase "start", in this order: the keys of `deps.handlers`. */
export const START_HANDLERS = ["detonateDuePendingBlasts", "applyErosionAuraTurnStart", "runAuraEnterStartHalf", "applyOverwhelmTurnStart", "runSustainedTurnStart"];
/** Turn-end handlers run for phase "end", in this order. */
export const END_HANDLERS = ["runAuraOwnSaves", "runAuraEnterEndHalf", "clearMandibleFrenzyOnTurnEnd"];
/** The other turn-change calls of module.mjs's updateCombat handler that this hook NEVER runs (each could end the combat, play an AI turn or sweep the scene). */
export const EXCLUDED_HANDLERS = [
  "maybeResolveCombat", "startTurnDancing", "emitTurnStart", "autoPlayCombatantTurnIfDue", "runImprisonedTurnStart", "runProximityTurnReactions", "runCreatureEventsTurnChange",
  "applyDuePendingReawakens", "runSaveOutcomeTurnStart", "expireImpalingGrabs",
];

const activeGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false;
const refuse = (verb, why) => new Error(`holdAi: ${why}; refusing to ${verb}, nothing run`);
const partyMemberIdsNow = () => {
  try {
    return listOf(globalThis.game?.actors?.party?.members).map((m) => m?.id).filter(Boolean);
  } catch {
    return [];
  }
};

/** A view over `target`: reads fall through to it (methods bound to the REAL object, getters read with it as `this`), except the keys of `over`, which read as given. Writes are not allowed through the view. */
function overlay(target, over) {
  return new Proxy(target, {
    get(t, prop) {
      if (Object.prototype.hasOwnProperty.call(over, prop)) return over[prop];
      const value = Reflect.get(t, prop, t);
      return typeof value === "function" ? value.bind(t) : value;
    },
    has: (t, prop) => Object.prototype.hasOwnProperty.call(over, prop) || Reflect.has(t, prop),
    set() {
      return false;
    },
  });
}

/** The combat as the handlers should see it: `combatant`, `previous`, `round`, `turn` overridden; everything else is the real combat. */
export const combatView = (combat, { current, previous, round, turn }) => overlay(combat, { combatant: current, previous, round, turn });
/** The token document as the entry check should see it: `x` and `y` overridden (pixels, top-left), everything else the real document. */
export const tokenView = (tokenDoc, { x, y }) => overlay(tokenDoc, { x, y });

const isCell = (c) => Number.isInteger(c?.col) && Number.isInteger(c?.row) && c.col >= 0 && c.row >= 0;

/** `deps = { isGm, getCombat, messages, partyMemberIds, handlers, entry: { run, core, positionOf, combatantForTokenId } }` (defaults read `game`). */
export function createScratchTurnApi(deps = {}) {
  let inFlight = false;

  /** Every guard shared by both hooks; returns the combat. Throws before anything runs. */
  function guardCombat(combatId, verb) {
    const isGm = deps.isGm ?? activeGm;
    const getCombat = deps.getCombat ?? ((id) => globalThis.game?.combats?.get?.(id));
    if (!isGm()) throw refuse(verb, `${verb} is GM only`);
    const combat = getCombat(combatId ?? globalThis.game?.combat?.id);
    if (!combat) throw refuse(verb, `no combat "${combatId}"`);
    assertScratchHeldCombat(combat, verb, { requireZz: true });
    const party = Array.from((deps.partyMemberIds ?? partyMemberIdsNow)() ?? []);
    for (const c of listOf(combat.combatants)) {
      const actor = c?.actor;
      if (!actor) continue;
      if (isScratchPlayerActor(actor, combat.scene, { partyMemberIds: party })) continue;
      if (actor.type === "character" || actor.type === "party" || actor.hasPlayerOwner || party.includes(actor.id)) {
        throw refuse(verb, `the combat holds a character, Party member or player-owned actor ("${c.name ?? actor.name ?? c.id}")`);
      }
    }
    return combat;
  }

  const messagesNow = () => (deps.messages ?? (() => listOf(globalThis.game?.messages)))();
  const takeLock = (verb) => {
    if (inFlight) throw refuse(verb, "a scratch turn hook is already running (a second call)");
    inFlight = true;
  };
  /** Runs `fn` with the lock held and returns `{ result, messages, notes }` (the chat messages it created and the GM-whisper lines among them). */
  async function captured(fn) {
    const seen = new Set(messagesNow().map((m) => m.id));
    const result = await fn();
    const created = messagesNow().filter((m) => !seen.has(m.id));
    return { result, messages: created.map((m) => m.id), notes: created.filter(isWhisper).flatMap((m) => textLines(m.content)).slice(0, MAX_NOTES) };
  }

  return {
    async runTurnHandlers(combatId, opts = {}) {
      const verb = "run turn handlers";
      const combat = guardCombat(combatId, verb);
      const combatant = listOf(combat.combatants).find((c) => c?.id === opts?.combatantId);
      if (!combatant) throw refuse(verb, `no combatant "${opts?.combatantId}" in this combat`);
      const phase = opts?.phase;
      if (phase !== "start" && phase !== "end") throw refuse(verb, `phase must be "start" or "end" (got ${JSON.stringify(phase ?? null)})`);
      takeLock(verb);
      try {
        const round = combat.round ?? null;
        const turn = combat.turn ?? null;
        const view = phase === "start"
          ? combatView(combat, { current: combatant, previous: null, round, turn })
          : combatView(combat, { current: combat.combatant ?? null, previous: { round, turn, combatantId: combatant.id, tokenId: combatant.tokenId ?? combatant.token?.id ?? null }, round, turn });
        const ctx = { changes: { turn }, combatant, phase };
        const names = phase === "start" ? START_HANDLERS : END_HANDLERS;
        const { result: ran, messages, notes } = await captured(async () => {
          const out = [];
          for (const name of names) {
            const fn = deps.handlers?.[name];
            if (typeof fn !== "function") {
              out.push({ name, error: `no handler "${name}" supplied` });
              continue;
            }
            try {
              await fn(view, ctx);
              out.push({ name, error: null });
            } catch (err) {
              out.push({ name, error: String(err?.message ?? err) });
            }
          }
          return out;
        });
        return { ok: true, phase, combatant: { id: combatant.id, name: combatant.name ?? null }, ran, messages, notes, round, turn };
      } finally {
        inFlight = false;
      }
    },

    async runAuraEntry(combatId, opts = {}) {
      const verb = "run an aura entry";
      const combat = guardCombat(combatId, verb);
      const scene = combat.scene;
      const tokenDoc = scene?.tokens?.get?.(opts?.tokenId) ?? listOf(scene?.tokens).find((t) => t?.id === opts?.tokenId);
      if (!tokenDoc) throw refuse(verb, `no token "${opts?.tokenId}" on this scene`);
      const owner = deps.entry?.combatantForTokenId?.(combat, tokenDoc.id) ?? null;
      if (!owner) throw refuse(verb, `token "${tokenDoc.id}" is not a combatant of this combat`);
      const toCell = opts?.toCell;
      const size = scene?.grid?.size;
      if (!isCell(toCell) || !Number.isFinite(size) || size <= 0) throw refuse(verb, "toCell must be { col, row } of non-negative integers on a scene with a grid size");
      if (!Number.isFinite(scene.width) || !Number.isFinite(scene.height) || (toCell.col + (tokenDoc.width ?? 1)) * size > scene.width || (toCell.row + (tokenDoc.height ?? 1)) * size > scene.height) {
        throw refuse(verb, `toCell ${toCell.col},${toCell.row} puts the token outside the scene`);
      }
      const before = { x: tokenDoc.x, y: tokenDoc.y };
      const known = (deps.entry?.positionOf ?? ((t) => ({ x: t.x, y: t.y })))(tokenDoc);
      if (known?.x !== before.x || known?.y !== before.y) throw refuse(verb, `token "${tokenDoc.id}" has a pending arrival record (its move has not landed); wait for it to settle`);
      takeLock(verb);
      try {
        const view = tokenView(tokenDoc, { x: toCell.col * size, y: toCell.row * size });
        let error = null;
        const { messages, notes } = await captured(async () => {
          try {
            await deps.entry.run(combat, view, before, deps.entry.core);
          } catch (err) {
            error = String(err?.message ?? err);
          }
        });
        return { ok: error === null, ...(error === null ? {} : { error }), tokenId: tokenDoc.id, toCell, messages, notes, round: combat.round ?? null, turn: combat.turn ?? null };
      } finally {
        inFlight = false;
      }
    },
  };
}
