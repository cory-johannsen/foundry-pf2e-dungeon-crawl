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
 *
 * #1965: the one exception is the read-only bleed lock (bleed-lock.mjs), which cancels a persistent-bleed recovery
 * flat check inside Sanguine Rain on every client: the victim rolls it on their own client.
 */
import { acBonusIntercept, installCheckRollWrapperIfVerified, rerollDeciderFor, skillBoostIntercept, skillCheckReactionIntercept } from "./check-roll-intercept.mjs";
import { bleedLockIntercept } from "./bleed-lock.mjs"; // #1965
import { aiRevealPolicy, askUnveilReveal } from "./unveil-secret.mjs";
import { applyMythicProficiency, commitRewriteFate, decideRewriteFate, refundRewriteFate } from "./mythic-points.mjs";
import { collectActionInReachSkillOptions, collectDefensiveReactionOptions, commitSkillCheckReaction, isModuleCombat, isModuleRollingSave, markReactionUsed, recordMythicEvent } from "./dungeon-combat.mjs";
import { collectSkillBoostOptions, collectSkillRerollOptions, commitSkillBoost } from "./npc-skill-reaction-rolls.mjs"; // #1893
import {
  collectSaveRerollOptions,
  reactionInterceptionSettingOn,
  recordSaveRerollError,
  reserveSaveRerollReactor,
  saveRerollHoldMs,
  unveilReactionAvailable,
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

/** #1117: Rewrite Fate for an AI-controlled mythic combatant -- GM clients only
 * (the point write needs the GM, and AI actors roll there). */
function liveRewriteFate() {
  if (!game.user?.isGM) return null;
  return {
    isAi: (combatant) => combatant.getFlag?.(MODULE_ID, "agentControlled") === true,
    decide: decideRewriteFate,
    spend: (actor) => commitRewriteFate({ actor }),
    refund: (actor, useId) => refundRewriteFate({ actor, useId }),
    prepare: (check, actor) => applyMythicProficiency({ check, actor, pwol: game.pf2e?.settings?.variants?.pwol?.enabled === true }),
    // The AI history row: what the reroll was, the points spent and left.
    record: ({ combatant, spent, first, second }) =>
      recordMythicEvent(game.combat, combatant, {
        kind: "rewriteFate",
        summary: "Rewrite Fate",
        text: `rerolled with mythic proficiency (${first?.total} -> ${second?.total})`,
        spent: spent ? spent.before - spent.after : 1,
        before: spent?.before ?? 0,
        after: spent?.after ?? 0,
      }),
  };
}

const CHECK_LABELS = { "attack-roll": "attack roll", "saving-throw": "saving throw", "skill-check": "skill check", "perception-check": "Perception check", "flat-check": "flat check" };

/** #1612: Unveil Secret for the live combat -- on every client (a player's own check
 * rolls on their client; the spend and the marker's end are committed by the active GM
 * from the card's flag, like #1035). `end` also deletes the marker right away where
 * this client may. */
function liveUnveilSecret() {
  return {
    isAi: (combatant) => combatant.getFlag?.(MODULE_ID, "agentControlled") === true,
    policy: aiRevealPolicy,
    prompt: (dragon, roller, rollContext) =>
      askUnveilReveal({
        dragonName: dragon.name,
        targetName: roller.name,
        checkLabel: CHECK_LABELS[rollContext.type] ?? "check",
        timeoutMs: Math.max(0, saveRerollHoldMs() - 250),
      }),
    spend: (combat, dragon) => reserveSaveRerollReactor(dragon, combat),
    reactionAvailable: unveilReactionAvailable,
    end: async (marker) => {
      if (game.user?.isGM || marker.isOwner) await marker.delete();
    },
  };
}

/** #1035: the reroll decider for the live combat. The reaction rerolls stand
 * down whenever the module itself is rolling the save (applySaveReactions owns
 * that path); #1117's Rewrite Fate does not -- the held roll hands the module's
 * caller the winning roll, so its outcome is the final one. */
function liveRerollDecider(check, context) {
  const combat = game.combat;
  if (!combat || !isModuleCombat(combat)) return null;
  const moduleRolling = isModuleRollingSave();
  try {
    return rerollDeciderFor(combat, {
      collectOptions: moduleRolling ? () => [] : collectSaveRerollOptions,
      reserve: reserveSaveRerollReactor,
      randomId: () => foundry.utils.randomID(),
      rewriteFate: liveRewriteFate(),
      unveilSecret: liveUnveilSecret(),
      // #1893: Halfling Luck / Fate's Threads. Held even for a module-rolled save: no registry row answers these
      // items, so applySaveReactions never offers them, and the held roll hands the caller the winning roll.
      skillReroll: { collectOptions: collectSkillRerollOptions, reserve: reserveSaveRerollReactor },
    })(check, context);
  } catch (err) {
    recordSaveRerollError(err);
    return null;
  }
}

/** #1403: the GM-only intercept -- AC-bonus reactions on attack rolls, then actionInReach reactions on
 * skill checks made as an action (the type gates are disjoint, so the first non-null result wins). */
function gmIntercept() {
  const getCombat = () => (game.combat && isModuleCombat(game.combat) ? game.combat : null);
  const acBonus = acBonusIntercept({
    getCombat,
    collectOptions: (combat, target, attacker, ctxBase) => collectDefensiveReactionOptions(combat, target, attacker, "targetedByAttack", ctxBase),
    commit: commitAcBonusReaction,
  });
  const skillReaction = skillCheckReactionIntercept({
    getCombat,
    collectOptions: collectActionInReachSkillOptions,
    commit: commitSkillCheckReaction,
  });
  // #1893: Nanite Surge / Quick Lesson (a +2 before the roll); only when no earlier intercept took the roll.
  const skillBoost = skillBoostIntercept({ getCombat, collectOptions: collectSkillBoostOptions, commit: commitSkillBoost });
  // #1965: the bleed lock goes first; it is read-only and cancels a roll nobody else should adjust.
  const bleedLock = bleedLockIntercept();
  return async (check, context) => bleedLock(check, context) ?? (await acBonus(check, context)) ?? (await skillReaction(check, context)) ?? skillBoost(check, context);
}

export function installCheckRollInterception() {
  const isGM = !!game.user?.isGM;
  try {
    return installCheckRollWrapperIfVerified({
      checkClass: game.pf2e?.Check,
      intercept: isGM ? gmIntercept() : bleedLockIntercept(), // #1965: a player's own recovery roll runs on their client
      rerollDecider: liveRerollDecider,
      holdTimeoutMs: saveRerollHoldMs,
      enabled: reactionInterceptionSettingOn,
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #1034: installing the Check.roll wrapper failed:`, err?.message ?? err);
    return false;
  }
}
