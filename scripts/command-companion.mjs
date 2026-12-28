/**
 * #4113: "Command the companion", a lord's-turn candidate for a united minion companion that has NO combatant. pf2e refuses a Combatant for a minion-trait actor, and the
 * Minion trait says "Your minion acts on your turn in combat, once per turn, when you spend an action to issue it commands", so the companion never acts on its own.
 * Unified Stance's Quickened companion "when Commanded, can use the extra action to Stride or Strike" (unified-stance.mjs gives the companion the effect). This candidate is
 * that Command: it costs ONE of the lord's actions, then the companion takes ONE action, a Strike on the nearest foe in reach or else a Stride toward it, through the token
 * stand-in `{ id, token, actor, tokenOnly }` (united-companions.mjs `standInOf`; a static read of the Stride and Strike primitives found they read only `token` and `actor`
 * off the mover). Once per turn: the companion's token id goes in the turn state's `commanded` list (the list `commandMinion` uses).
 *
 * NAMED LIMITS: the companion has no turn of its own and no initiative; AI foes still do not target it (`combatantOpponents` is unchanged); only the Unified Stance companion
 * (the effect keyed to this lord), no other minion type; id-keyed bookkeeping the stand-in cannot join (a damager record, a grab) names the token id; the companion's Strike is
 * the multiple attack penalty of its first attack (it has no turn state of its own).
 * Imports no combat module (#2388): the primitives are injected (`nearestOpponent`, `playMinionCommand`).
 */
import { standInOf, unitedCompanionOf } from "./united-companions.mjs";
import { UNIFIED_STANCE_FLAG } from "./unified-stance.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const COMMAND_COMPANION_KIND = "commandCompanion";
const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};

/** The Unified Stance effect on `companionActor` that is keyed to the lord `lordActorId`, or null. */
function stanceEffectFor(companionActor, lordActorId) {
  const effects = companionActor?.itemTypes?.effect ?? listOf(companionActor?.items).filter((i) => i?.type === "effect");
  return listOf(effects).find((e) => e?.flags?.[MODULE_ID]?.[UNIFIED_STANCE_FLAG]?.lordActorId === lordActorId) ?? null;
}

/** `{ token, standIn }` for the lord's commandable companion, or null: united, living, the effect keyed to this lord, no combatant of its own. */
function commandableCompanion(combat, lord) {
  const actor = lord?.actor;
  const scene = combat?.scene ?? lord?.combat?.scene ?? null;
  if (!actor || !scene || !lord.token) return null;
  const found = unitedCompanionOf(actor, scene, { ownToken: lord.token });
  if (found.ok !== true || !found.token?.actor) return null;
  const token = found.token;
  if (listOf(combat?.combatants).some((c) => (c.tokenId ?? c.token?.id) === token.id)) return null;
  if (!stanceEffectFor(token.actor, actor.id)) return null;
  return { token, standIn: standInOf(token) };
}

/** The `commandCompanion` candidates (at most one). ctx: `{ actionsRemaining, turnState, nearestOpponent(combat, standIn) }`. */
export function commandCompanionCandidates(lord, ctx = {}) {
  if (!(ctx.actionsRemaining >= 1)) return [];
  const combat = lord?.combat ?? ctx.combat ?? null;
  const mine = commandableCompanion(combat, lord);
  if (!mine) return [];
  if ((ctx.turnState?.commanded ?? []).includes(mine.token.id)) return [];
  if (!ctx.nearestOpponent?.(combat, mine.standIn)) return [];
  const name = mine.token.name ?? mine.token.actor?.name ?? "the companion";
  return [{
    id: `${COMMAND_COMPANION_KIND}:${mine.token.id}`, type: COMMAND_COMPANION_KIND, cost: 1, label: "Command the companion", companionTokenId: mine.token.id, minionIds: [mine.token.id],
    summary: `Command ${name}: it spends its Unified Stance extra action to Stride or Strike`,
  }];
}

/** The closure `buildCandidateList` calls: `(candidates, actionsRemaining, turnState) => candidates`; `[]` on any error (an offer never breaks a turn). `deps`: `{ nearestOpponent }`. */
export function commandOfferFor(lord, deps = {}) {
  return (_candidates, actionsRemaining, turnState) => {
    try {
      return commandCompanionCandidates(lord, { actionsRemaining, turnState, nearestOpponent: deps.nearestOpponent });
    } catch (err) {
      console.error(`${MODULE_ID} | #4113: offering Command the companion failed:`, err?.message ?? err);
      return [];
    }
  };
}

/**
 * Executes the Command: re-checks that the companion is still the lord's, living and has the effect, then the companion takes one action through
 * `core.playMinionCommand(combat, standIn, { actions: 1 })`. `{ performed: false }` when the pick is stale or the companion did nothing. Never throws.
 */
export async function executeCommandCompanion(combat, lord, candidate, core) {
  const noop = { performed: false };
  try {
    const mine = commandableCompanion(combat, lord);
    if (!mine || mine.token.id !== candidate?.companionTokenId) return noop;
    const { strikes = 0, moves = 0 } = (await core.playMinionCommand(combat, mine.standIn, { actions: 1 })) ?? {};
    if (!strikes && !moves) return noop;
    const name = mine.token.name ?? mine.token.actor?.name ?? "The companion";
    return { performed: true, text: `commanded ${name}: ${strikes ? "Strike" : "Stride"}`, tone: "success", attacks: 0 };
  } catch (err) {
    console.error(`${MODULE_ID} | #4113: Command the companion failed:`, err?.message ?? err);
    return noop;
  }
}
