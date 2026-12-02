/**
 * #1034: the Foundry-bound wiring for check-roll-intercept.mjs -- installs the
 * `game.pf2e.Check.roll` wrapper at `ready` with the AC-bonus reaction
 * intercept, using #931's own reaction gates and economy.
 *
 * GM clients only: committing a pre-roll reaction writes the combat's
 * `reactionUsed` flag, which a player client cannot do. A player's own attack
 * roll therefore keeps #931's retroactive path (handleAttackRollForReactions);
 * AI Strikes and GM-rolled attacks (which run on a GM client) get the
 * pre-roll DC adjustment.
 *
 * #1035: the wrapper installs on EVERY client, because a player's own save
 * rolls on the player's client. Only the reroll decider runs there (it is
 * read-only: it reads replicated combat data and the commit is relayed to the
 * active GM by a flag on the one final chat message); the AC-bonus intercept
 * stays GM-only since it commits inline.
 */
import { acBonusIntercept, installCheckRollWrapperIfVerified, rerollDeciderFor } from "./check-roll-intercept.mjs";
import { collectDefensiveReactionOptions, isModuleCombat, isModuleRollingSave, markReactionUsed } from "./dungeon-combat.mjs";
import {
  collectSaveRerollOptions,
  reactionInterceptionSettingOn,
  recordSaveRerollError,
  reserveSaveRerollReactor,
  saveRerollHoldMs,
} from "./reaction-intercept.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Marks the reaction used and announces it (before the dice are rolled). */
async function commitAcBonusReaction(combat, chosen, attacker) {
  const { reactor, def } = chosen;
  await markReactionUsed(combat, reactor.id, combat.round);
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  await ChatMessage.create({
    content: game.i18n.format("PF2EDC.Dungeon.Combat.ReactionAcBonusPreRollChat", {
      name: esc(reactor.name),
      reaction: esc(def.label),
      bonus: def.acBonus,
      attacker: esc(attacker?.name ?? "the attacker"),
    }),
  });
}

/** #1035: the reroll decider for the live combat; null whenever the module
 * itself is rolling the save (applySaveReactions owns that path). */
function liveRerollDecider(check, context) {
  const combat = game.combat;
  if (!combat || !isModuleCombat(combat) || isModuleRollingSave()) return null;
  try {
    return rerollDeciderFor(combat, {
      collectOptions: collectSaveRerollOptions,
      reserve: reserveSaveRerollReactor,
      randomId: () => foundry.utils.randomID(),
    })(check, context);
  } catch (err) {
    recordSaveRerollError(err);
    return null;
  }
}

export function installCheckRollInterception() {
  const isGM = !!game.user?.isGM;
  try {
    return installCheckRollWrapperIfVerified({
      checkClass: game.pf2e?.Check,
      intercept: isGM
        ? acBonusIntercept({
            getCombat: () => (game.combat && isModuleCombat(game.combat) ? game.combat : null),
            collectOptions: (combat, target, attacker, ctxBase) =>
              collectDefensiveReactionOptions(combat, target, attacker, "targetedByAttack", ctxBase),
            commit: commitAcBonusReaction,
          })
        : () => null,
      rerollDecider: liveRerollDecider,
      holdTimeoutMs: saveRerollHoldMs,
      enabled: reactionInterceptionSettingOn,
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #1034: installing the Check.roll wrapper failed:`, err?.message ?? err);
    return false;
  }
}
