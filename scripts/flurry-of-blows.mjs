/**
 * #1718: a human player's Flurry of Blows (Monk flourish, 1 action: "Make two
 * unarmed Strikes. If both hit the same creature, combine their damage for the
 * purpose of resistances and weaknesses. Apply your multiple attack penalty
 * normally."). Triggered by the feat's chat card on the author's own client;
 * no movement is involved. Structure mirrors defensive-advance.mjs, without
 * its keyboard-settle / pending-state logic.
 *
 * COMBINED-DAMAGE MECHANISM (the Task 1 spike, verified against the installed
 * pf2e source, applyIWR / actor.applyDamage):
 *  - pf2e applies resistances and weaknesses per DamageInstance of the roll
 *    it is handed. Two separate damage messages, each applied by
 *    handleManualStrikeDamage, would subtract a resistance once per Strike.
 *    A roll holding two same-type instances would too.
 *  - So when both Strikes hit, neither damage roll posts its own message
 *    (`createMessage: false` returns the evaluated DamageRoll and posts
 *    nothing). The two rolls' instances are merged into ONE instance per
 *    damage type (combineHits / damageFormulaFor), evaluated as a fixed-number
 *    DamageRoll, and posted as a single damage-roll message from the player.
 *    handleManualStrikeDamage then applies it once through the normal path
 *    (Shield Block, critical deck, defeat), and pf2e's applyIWR subtracts
 *    each resistance once from the sum.
 *  - A single hit posts its own roll through the same helper.
 *  - Tracker side: with one damage message in the activity the tracker's
 *    DamageCombinator (needs two) does nothing, so it cannot double-post.
 *  - Because damage is held until both Strikes are rolled, "the first Strike
 *    defeats the target" is judged conservatively (wouldDefeat): the first
 *    hit alone must be lethal and the target must have no resistances or
 *    immunities. Otherwise the second Strike is still rolled and the combined
 *    damage resolves the kill.
 */
import { areHostile } from "./force-hostility.mjs";
import { degreeToOutcome } from "./defensive-advance-logic.mjs";
import { defaultDeps as defensiveAdvanceDeps, waitForTrackerLog } from "./defensive-advance.mjs";
import { rollStrikeDamage } from "./strike-damage.mjs";
import {
  isFlurryMessage, validateFlurryTarget, pickUnarmedStrike, flurryVariants, flourishAlreadyUsed,
  logHasMessage, combineHits, damageFormulaFor, isUnarmedMeleeStrike,
} from "./flurry-of-blows-logic.mjs";
import { TRACKER_NAMESPACE } from "./defensive-advance-logic.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const LANG = "PF2EDC.Dungeon.Combat.Flurry";
const TAG = `${MODULE_ID} | #1718:`;

const REASON_KEY = {
  none: "NoTarget", multiple: "MultipleTargets", self: "NotHostile",
  notHostile: "NotHostile", notInCombat: "NotHostile", defeated: "NotHostile",
};

function isFlourishMessage(id) {
  const m = globalThis.game?.messages?.get?.(id);
  if (!m) return false;
  if (m.item?.traits?.has?.("flourish")) return true;
  const opts = m.flags?.pf2e?.origin?.rollOptions;
  return Array.isArray(opts) && opts.includes("origin:item:trait:flourish");
}

/**
 * Whether the first hit's damage alone is certain to defeat the target. Only
 * true for a target with no resistances or immunities (they could shave the
 * damage), so a wrong "yes" can never skip a Strike the target survives.
 */
function targetWouldBeDefeated(targetActor, roll) {
  const attrs = targetActor?.attributes;
  const hp = attrs?.hp;
  if (!hp || (attrs.resistances?.length ?? 0) > 0 || (attrs.immunities?.length ?? 0) > 0) return false;
  return Number(roll?.total) >= (Number(hp.value) || 0) + (Number(hp.temp) || 0);
}

/**
 * Posts the damage of the Flurry's hits as ONE damage-roll chat message from
 * the player (see the mechanism note atop this file). `hits` is
 * `[{ roll, outcome }]`, one entry per Strike that hit.
 */
export async function postFlurryDamage({ strike, mover, target, hits }) {
  const g = globalThis;
  const targetActor = target.actor;
  const critImmune = !!targetActor?.attributes?.immunities?.some?.((i) => i.type === "critical-hits");
  const instancesOf = (roll) =>
    (roll.instances ?? []).map((i) => ({
      type: i.type,
      total: critImmune && typeof i.critImmuneTotal === "number" ? i.critImmuneTotal : i.total,
      precision: i.componentTotal?.("precision") ?? 0,
      splash: i.componentTotal?.("splash") ?? 0,
      persistent: !!i.persistent,
    }));

  let roll = hits[0].roll;
  if (hits.length > 1) {
    const DamageRoll = g.CONFIG.Dice.rolls.find((r) => r.name === "DamageRoll");
    const formula = damageFormulaFor(combineHits(hits.map((h) => instancesOf(h.roll))));
    roll = await new DamageRoll(formula, {}, {
      rollerId: g.game.userId,
      degreeOfSuccess: 2,
      bypass: hits[0].roll.options?.bypass,
      showBreakdown: hits[0].roll.options?.showBreakdown,
    }).evaluate();
  }

  const outcome = hits.some((h) => h.outcome === "criticalSuccess") ? "criticalSuccess" : "success";
  const item = strike.item;
  const tokenDoc = mover.token;
  const targetRef = target.actor && target.token ? { actor: target.actor.uuid, token: target.token.uuid } : null;
  const title = g.game.i18n.localize(`${LANG}.DamageTitle`);
  await roll.toMessage({
    speaker: g.ChatMessage.getSpeaker({ actor: mover.actor, token: tokenDoc }),
    flavor: `<h4 class="action"><strong>${title}</strong></h4>`,
    flags: {
      pf2e: {
        context: {
          type: "damage-roll",
          sourceType: "attack",
          actor: mover.actor?.id ?? null,
          token: tokenDoc?.id ?? null,
          target: targetRef,
          domains: [],
          options: ["damage-roll", `item:type:${item?.type ?? "weapon"}`],
          outcome,
          messageMode: g.game.settings?.get?.("core", "messageMode"),
        },
        target: targetRef,
        origin: item?.getOriginData?.(),
      },
    },
  }, { create: true });
}

export function defaultDeps() {
  return {
    ...defensiveAdvanceDeps(),
    areHostile,
    rollStrikeDamage,
    postDamage: postFlurryDamage,
    wouldDefeat: targetWouldBeDefeated,
    isFlourish: isFlourishMessage,
  };
}

const trackerLogOf = (combatant) => combatant?.flags?.[TRACKER_NAMESPACE]?.log;

/**
 * createChatMessage: the author's own client rolls both unarmed Strikes when
 * their Flurry of Blows feat card appears. Never throws.
 */
export async function onFlurryCard(message, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  const debug = (why) => d.log?.debug?.(`${TAG} Flurry of Blows skipped: ${why}`);
  try {
    if (!isFlurryMessage(message)) return;
    if (message.author?.id !== d.game.user?.id) return debug("card is not ours");
    const sceneId = message.speaker?.scene;
    const combat = d.game.combats?.contents?.find(
      (c) => c.scene?.id === sceneId && d.isModuleCombat(c) && (c.started ?? c.round > 0),
    );
    if (!combat) return debug("no started module combat on the card's scene");
    const mover = combat.combatants.find((c) => c.tokenId === message.speaker?.token);
    if (!mover || mover.isDefeated) return debug("acting combatant missing or defeated");
    if (mover.getFlag(MODULE_ID, "agentControlled")) return debug("combatant is AI-controlled");
    if (combat.combatant?.id !== mover.id) return debug("not this combatant's turn");

    // The tracker charges the action when it logs the card; wait for that so
    // the MAP count and the flourish check see the settled log.
    await waitForTrackerLog(mover, (log) => logHasMessage(log, message.id), { sleepFn: d.sleepFn });

    if (flourishAlreadyUsed(trackerLogOf(mover), { excludeMsgId: message.id, isFlourish: d.isFlourish })) {
      d.notify(`${LANG}.FlourishUsed`);
      return debug("a flourish was already used this turn");
    }

    const checked = validateFlurryTarget({
      targets: d.game.user?.targets, actorTokenId: mover.tokenId, combat, hostile: true,
    });
    if (!checked.ok) {
      d.notify(`${LANG}.${REASON_KEY[checked.reason] ?? "NotHostile"}`);
      return debug(`target rejected (${checked.reason})`);
    }
    const target = checked.combatant;
    if (!d.areHostile(combat, mover, target)) {
      d.notify(`${LANG}.NotHostile`);
      return debug("target is not hostile");
    }

    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const distance = d.chebyshevSquares(mover.token, target.token, gridSize);
    const strike = pickUnarmedStrike(mover.actor?.system?.actions, distance, {
      reachOf: (a) => d.actionReachSquares(a, gridDistanceFt),
      isUnarmedMelee: isUnarmedMeleeStrike,
    });
    if (!strike) {
      d.notify(`${LANG}.NoStrike`);
      return debug("no ready unarmed melee Strike in reach");
    }

    const log = trackerLogOf(mover);
    const [first, second] = Array.isArray(log) ? flurryVariants(log) : [0, 1];
    const pickVariant = (i) => strike.variants[Math.min(i, strike.variants.length - 1)];
    const targetRef = { document: target.token };

    await d.withDialogsSuppressed(d.game, async () => {
      const hits = [];
      const strikeOnce = async (variantIndex) => {
        const roll = await pickVariant(variantIndex).roll({ target: targetRef, createMessage: true, skipDialog: true });
        const outcome = degreeToOutcome(roll?.degreeOfSuccess ?? roll?.options?.degreeOfSuccess);
        if (!outcome) return null;
        const damage = await d.rollStrikeDamage(strike, { target: targetRef, outcome, createMessage: false });
        return damage ? { roll: damage, outcome } : null;
      };

      const one = await strikeOnce(first);
      if (one) hits.push(one);
      if (one && d.wouldDefeat(target.actor, one.roll)) {
        d.log?.debug?.(`${TAG} first Strike alone defeats the target; skipping the second`);
      } else {
        const two = await strikeOnce(second);
        if (two) hits.push(two);
      }
      if (hits.length) await d.postDamage({ strike, mover, target, hits });
    });
  } catch (err) {
    d.log.error?.(`${TAG} Flurry of Blows failed:`, err?.message ?? err);
  }
}

/** Registers the createChatMessage hook (wrapped so Foundry's extra args never become `deps`). */
export function registerFlurryOfBlowsHooks(hooks = globalThis.Hooks) {
  hooks.on("createChatMessage", (message) => onFlurryCard(message));
}
