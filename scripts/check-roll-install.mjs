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
 */
import { acBonusIntercept, installCheckRollWrapperIfVerified } from "./check-roll-intercept.mjs";
import { collectDefensiveReactionOptions, isModuleCombat, markReactionUsed } from "./dungeon-combat.mjs";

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

export function installCheckRollInterception() {
  if (!game.user?.isGM) return false;
  try {
    return installCheckRollWrapperIfVerified({
      checkClass: game.pf2e?.Check,
      intercept: acBonusIntercept({
        getCombat: () => (game.combat && isModuleCombat(game.combat) ? game.combat : null),
        collectOptions: (combat, target, attacker, ctxBase) =>
          collectDefensiveReactionOptions(combat, target, attacker, "targetedByAttack", ctxBase),
        commit: commitAcBonusReaction,
      }),
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #1034: installing the Check.roll wrapper failed:`, err?.message ?? err);
    return false;
  }
}
