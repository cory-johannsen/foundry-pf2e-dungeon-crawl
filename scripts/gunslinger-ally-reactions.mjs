/**
 * #2288: three Gunslinger reactions left out of #1880 (pf2e 8.7.2 text, pinned by name AND description hash in npc-reactions.mjs):
 *
 *  - Instant Return (level 16): "Trigger: an enemy misses you with a ranged attack using a type of ammunition appropriate to your
 *    weapon. Requirements: you're wielding an unloaded firearm or crossbow. Interact to load the projectile into your weapon, then
 *    make a Strike with the required weapon against the triggering opponent."
 *  - Fake Out (level 2): "Trigger: an ally is about to use an action that requires an attack roll, targeting a creature within your
 *    weapon's first range increment. Requirements: you're wielding a loaded firearm or crossbow. Make an attack roll to Aid the
 *    triggering attack."
 *  - Redirecting Shot (level 10, fortune): "Trigger: an ally misses with a ranged attack that uses a thrown weapon or ammunition ...
 *    Discharge your firearm and roll a d20. Your ally uses this roll instead of their own, and the attack ignores any bonuses the
 *    target would gain against the attack from lesser or standard cover, as well as the flat check if the target is Concealed."
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it. The module's Strike functions call two seams (one line each, in
 * both rollAndApplyStrike and rollAndApplyStrikeAtVariant): `preAttackAssist` before the attack roll (Fake Out's modifier) and
 * `applyAllyAssistReactions` after the roll (Instant Return, Redirecting Shot). The only collaborator that still lives in the core,
 * `rollAndApplyStrikeAtVariant`, arrives through `installAllyReactions`. None of the three feat texts applies a misfire, so none is
 * gated on the owner-pinned misfire rule.
 *
 * Scope (spec): Fake Out and Redirecting Shot act only on attacks the module rolls itself (an AI-controlled ally's Strike); a
 * player's sheet roll has no hook. Instant Return answers an enemy's module-rolled ranged Strike. The enemy ammunition's special
 * effects cannot be read from its attack, so the Instant Return card says to apply them by hand.
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { rollForActor } from "./roll-for-actor.mjs"; // #2863
import { degreeOfSuccess, reactionGmNoteHtml, reactionItemsFor } from "./npc-reactions.mjs";
import { ammoLoaded, deflectingShotWeapon, findReloadAmmo, maxRangeFeet, wieldedWeapons, isRangedFirearm, firearmFunctional } from "./firearm-state.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { canTargetState, stateFor } from "./stealth-detection.mjs";
import { combatantAllies, isDownedCharacter, reactionDecisionNote, reloadsWithOneInteract, spendFirearmRound, strikeUsable } from "./combat-primitives.mjs";
import { combatantsSee, getReactionUsed, markReactionUsed, isAiSource, pf2eDistanceFeet, hasLineOfSight, combatantOpponents, reloadOneInteract, attackReactionContext } from "./combat-leaves.mjs";
import { isReactionActor } from "./combat-leaves-2.mjs";
import { coverInputFor, resolveReactions } from "./combat-leaves-3.mjs";
import { COVER_BONUS, coverBetween } from "./cover-calc.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const INSTANT_RETURN_ID = "instant-return";
export const FAKE_OUT_ID = "fake-out";
export const REDIRECTING_SHOT_ID = "redirecting-shot";
/** Aid's typical DC (pack actions/basic/aid.json: "The typical DC is 15"); the spec fixes Fake Out's attack roll against it. */
export const FAKE_OUT_DC = 15;
/** The actor flag holding the damage memory (an array, which setFlag replaces whole). */
export const FAKE_OUT_MEMORY_FLAG = "fakeOutDamage";

let core = null;

/** Hands the one core collaborator in: `{ rollAndApplyStrikeAtVariant }` (null clears it). */
export function installAllyReactions(collaborators) {
  core = collaborators ?? null;
}

const esc = (s) => globalThis.foundry?.utils?.escapeHTML?.(String(s)) ?? String(s);
const isMiss = (outcome) => outcome === "failure" || outcome === "criticalFailure";

/** The Strike action (usable now) that fires `weapon`. */
export function strikeForWeapon(actor, weapon) {
  return Array.from(actor?.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === weapon?.id) ?? null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Instant Return
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The weapon Instant Return loads: a wielded, working firearm or crossbow that is unloaded, can be loaded with one Interact (a
 * stack of ammunition appropriate to it is the module's proxy for "a type of ammunition appropriate to your weapon": the enemy's
 * own ammunition is not readable from its attack) and whose maximum range reaches `distanceFeet`. Null when none.
 */
export function instantReturnWeapon(actor, distanceFeet) {
  try {
    return (
      wieldedWeapons(actor).find((w) => {
        if (!isRangedFirearm(w) || !firearmFunctional(w) || ammoLoaded(w) || !reloadsWithOneInteract(actor, w)) return false;
        const ammo = findReloadAmmo(actor, w);
        const range = maxRangeFeet(w);
        return !!ammo && ammo.isMagazine !== true && range !== null && distanceFeet <= range;
      }) ?? null
    );
  } catch {
    return null;
  }
}

/** Whether `reactor` can react at all to an AI-origin trigger (conscious, with a token, the reaction free, may be a player). */
function reactorReady(combat, reactor, source) {
  if (!reactor?.actor || reactor.actor.type !== "character" || !reactor.token || reactor.isDefeated || isDownedCharacter(reactor)) return false;
  if (!isReactionActor(reactor, { allowPlayers: true, sourceIsAi: isAiSource(source) })) return false;
  return !getReactionUsed(combat, reactor.id, combat.round);
}

/** The reactor can see `other` (detection matrix) with a clear line. */
function seesCombatant(combat, reactor, other) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  return canTargetState(stateFor(matrix, other.id, reactor.id)) && combatantsSee(combat, reactor, other);
}

/**
 * Instant Return options for an enemy attack on `target` that missed: `[{ reactor, def, ctx }]` (one, the target itself). `ctxBase`
 * is `attackReactionContext`'s numbers. Needs a Strike (not a spell attack), a ranged attack, a miss, an enemy attacker the target
 * sees, and a loadable weapon (instantReturnWeapon) the attacker is within the maximum range of.
 */
export function collectInstantReturnOptions(combat, attacker, target, ctxBase) {
  try {
    if (!combat || !ctxBase?.isStrike || !ctxBase.isPhysicalRanged || !isMiss(ctxBase.outcome)) return [];
    if (!attacker?.token || !target?.token || attacker.id === target.id) return [];
    if (!reactorReady(combat, target, attacker)) return [];
    if (!combatantOpponents(combat, target).some((c) => c.id === attacker.id)) return [];
    const rows = reactionItemsFor(target.actor).filter(({ def }) => def.triggers.includes("targetedByAttackMiss"));
    if (!rows.length || !seesCombatant(combat, target, attacker)) return [];
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const weapon = instantReturnWeapon(target.actor, nearestSquares(target, attacker, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt))); // #4441
    if (!weapon) return [];
    return rows.map(({ def, item }) => ({
      reactor: target,
      def,
      ctx: { ...ctxBase, item, weaponId: weapon.id, weaponName: weapon.name, summary: `${target.name}: Instant Return, load the ${weapon.name} and Strike ${attacker.name}` },
    }));
  } catch (err) {
    console.warn(`${MODULE_ID} | #2288: collecting Instant Return failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * Executes a chosen Instant Return: everything is re-read now (a player may have taken a while). The load is free (the spec's
 * reading of "Interact to load the projectile", an owner-review point): one round is added to the appropriate ammunition stack and
 * the ordinary one-Interact reload (reloadOneInteract) then takes it, so the Gunslinger's own ammunition is net unchanged. A failed
 * add or reload puts the stack back, spends nothing and returns `{ performed: false }`. Then the Strike at the triggering attacker
 * (variant 0: a reaction Strike has no MAP) and the card. Never throws.
 */
export async function executeInstantReturn(combat, option, attacker, decision = null) {
  const noop = { performed: false, outcome: null };
  try {
    const { reactor, ctx } = option;
    const actor = reactor.actor;
    if (getReactionUsed(combat, reactor.id, combat.round) || reactor.isDefeated || attacker?.isDefeated) return noop;
    const weapon = wieldedWeapons(actor).find((w) => w.id === ctx.weaponId);
    if (!weapon || ammoLoaded(weapon) || !firearmFunctional(weapon) || !reloadsWithOneInteract(actor, weapon)) return noop;
    const ammo = findReloadAmmo(actor, weapon);
    if (!ammo || ammo.isMagazine === true || typeof ammo.update !== "function") return noop;
    const before = Number(ammo.quantity);
    try {
      await ammo.update({ "system.quantity": before + 1 });
    } catch (err) {
      console.warn(`${MODULE_ID} | #2288: Instant Return could not add the round:`, err?.message ?? err);
      return noop;
    }
    const loaded = await reloadOneInteract(actor, weapon.id);
    if (!loaded) {
      try {
        await ammo.update({ "system.quantity": before });
      } catch (err) {
        console.warn(`${MODULE_ID} | #2288: Instant Return could not put the stack back:`, err?.message ?? err);
      }
      return noop;
    }
    await markReactionUsed(combat, reactor.id, combat.round);
    const numbers = "The round loaded is the foe's ammunition: apply any special effects that ammunition would have. The Gunslinger's own ammunition is unchanged.";
    await ChatMessage.create({
      content: `<p><strong>Instant Return:</strong> ${esc(reactor.name)} loads the ${esc(weapon.name)} with ${esc(attacker?.name ?? "the attacker")}'s ammunition and Strikes back. Apply any special effects of the triggering ammunition.</p>${reactionGmNoteHtml(reactionDecisionNote(decision, numbers))}`,
    });
    const strike = strikeForWeapon(actor, weapon);
    let outcome = null;
    if (strike && core?.rollAndApplyStrikeAtVariant) {
      outcome = await core.rollAndApplyStrikeAtVariant(combat, reactor, attacker, strike.slug ?? strike.item?.slug ?? strike.label, 0, { strikeAction: strike });
    }
    return { performed: true, outcome };
  } catch (err) {
    console.error(`${MODULE_ID} | #2288: Instant Return failed:`, err?.message ?? err);
    return noop;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Fake Out
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Aid's result table as the circumstance modifier on the ally's roll (pack actions/basic/aid.json): critical success +2 (+3 if the
 * Gunslinger is a master with the check, +4 if legendary: `rank` is the Strike's proficiency rank, 3 and 4), success +1, failure
 * nothing, critical failure -1.
 */
export function fakeOutBonusFor(degree, rank = 1) {
  if (degree === "criticalSuccess") return Number(rank) >= 4 ? 4 : Number(rank) === 3 ? 3 : 2;
  if (degree === "success") return 1;
  if (degree === "criticalFailure") return -1;
  return 0;
}

/** `{ round, turn }`: the start of `combatantId`'s most recent turn (the one under way counts); null before its first turn. */
export function lastOwnTurnStart(combat, combatantId) {
  const turns = Array.from(combat?.turns ?? combat?.combatants ?? []);
  const index = turns.findIndex((c) => c?.id === combatantId);
  if (index < 0) return null;
  const round = Number(combat.round) || 0;
  const turn = Number(combat.turn) || 0;
  const start = turn >= index ? { round, turn: index } : { round: round - 1, turn: index };
  return start.round >= 1 ? start : null;
}

/** Whether the memory (`[{ targetId, weaponKey, round, turn }]`) holds damage to `targetId` with `weaponKey` at or after `lastTurnStart`. Pure. */
export function fakeOutDamageSince(memory, { targetId, weaponKey, lastTurnStart } = {}) {
  if (!Array.isArray(memory) || !lastTurnStart || !targetId || !weaponKey) return false;
  return memory.some((e) => e?.targetId === targetId && e?.weaponKey === weaponKey && (e.round > lastTurnStart.round || (e.round === lastTurnStart.round && e.turn >= lastTurnStart.turn)));
}

const hasFakeOutFeat = (actor) => Array.from(actor?.items ?? []).some((i) => i?.type === "feat" && /^Fake Out\b/i.test(i.name ?? ""));

/**
 * Records a damaging Strike for Fake Out's "+1 if you dealt damage to that enemy with the same weapon since the start of your last
 * turn": called from finishDamageBy with the tracked damage (every module Strike's damage passes there). Stamps the combat's
 * `(round, turn)` on the attacker's actor for that target and weapon (the Strike's slug), dropping entries more than two rounds old.
 * Only a Gunslinger with Fake Out records anything. Never throws.
 */
export async function recordFakeOutDamage(combat, tracked) {
  try {
    const attacker = tracked?.attacker;
    const actor = attacker?.actor;
    if (!combat || tracked?.kind !== "strike" || !(tracked.damaged > 0) || !tracked.limb || !tracked.target?.id) return;
    if (!hasFakeOutFeat(actor) || typeof actor.setFlag !== "function") return;
    const round = Number(combat.round) || 0;
    const stored = actor.getFlag?.(MODULE_ID, FAKE_OUT_MEMORY_FLAG);
    const kept = (Array.isArray(stored) ? stored : []).filter((e) => e && typeof e.round === "number" && e.round >= round - 2 && !(e.targetId === tracked.target.id && e.weaponKey === tracked.limb));
    kept.push({ targetId: tracked.target.id, weaponKey: tracked.limb, round, turn: Number(combat.turn) || 0 });
    await actor.setFlag(MODULE_ID, FAKE_OUT_MEMORY_FLAG, kept.slice(-30));
  } catch (err) {
    console.warn(`${MODULE_ID} | #2288: recording the Fake Out damage memory failed:`, err?.message ?? err);
  }
}

/**
 * Fake Out options before `attacker`'s attack roll on `target`: each ally of the attacker (a character with the feat and the
 * reaction free, on an AI-origin trigger) that sees the target and wields a loaded, working firearm or crossbow whose first range
 * increment reaches it. `[{ reactor, def, ctx }]`.
 */
export function collectFakeOutOptions(combat, attacker, target) {
  const options = [];
  try {
    if (!combat || !attacker?.token || !target?.token) return options;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    for (const reactor of combatantAllies(combat, attacker)) {
      if (reactor.id === attacker.id || reactor.id === target.id || !reactorReady(combat, reactor, attacker)) continue;
      const rows = reactionItemsFor(reactor.actor).filter(({ def }) => def.triggers.includes("allyAttackIncoming"));
      if (!rows.length || !seesCombatant(combat, reactor, target)) continue;
      const weapon = deflectingShotWeapon(reactor.actor, nearestSquares(reactor, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt))); // #4441
      const strike = weapon ? strikeForWeapon(reactor.actor, weapon) : null;
      if (!strike) continue;
      for (const { def, item } of rows) {
        options.push({
          reactor,
          def,
          ctx: { item, weaponId: weapon.id, weaponName: weapon.name, weaponKey: strike.slug ?? weapon.slug, allyId: attacker.id, allyName: attacker.name, summary: `${reactor.name}: Fake Out, Aid ${attacker.name}'s attack on ${target.name} with a roll of the ${weapon.name}` },
        });
      }
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #2288: collecting Fake Out failed:`, err?.message ?? err);
  }
  return options;
}

/** The roll options of the newest chat message: the Aid roll's own `item:proficiency:rank:N`. */
function proficiencyRankOf(message) {
  for (const option of message?.flags?.pf2e?.context?.options ?? []) {
    const m = /^item:proficiency:rank:(\d)$/.exec(String(option));
    if (m) return Number(m[1]);
  }
  return 1;
}

/**
 * Executes a chosen Fake Out: the Gunslinger's Strike (first variant, untargeted, no round spent) is rolled against DC 15 with
 * +1 circumstance when it dealt damage to that enemy with the same weapon since its last turn start. Returns
 * `{ performed, modifier }` where `modifier` is the circumstance Modifier for the ally's roll (null on a failure). The reaction is
 * spent once the roll was made. Never throws.
 */
export async function executeFakeOut(combat, option, attacker, target, decision = null) {
  const noop = { performed: false, modifier: null };
  try {
    const { reactor, ctx } = option;
    const actor = reactor.actor;
    if (getReactionUsed(combat, reactor.id, combat.round) || reactor.isDefeated) return noop;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const weapon = deflectingShotWeapon(actor, nearestSquares(reactor, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt))); // #4441
    const strike = weapon?.id === ctx.weaponId ? strikeForWeapon(actor, weapon) : null;
    if (!strike) return noop;
    const Modifier = globalThis.game?.pf2e?.Modifier;
    const damaged = fakeOutDamageSince(actor.getFlag?.(MODULE_ID, FAKE_OUT_MEMORY_FLAG), { targetId: target.id, weaponKey: strike.slug ?? weapon.slug, lastTurnStart: lastOwnTurnStart(combat, reactor.id) });
    const plusModifier = damaged && typeof Modifier === "function" ? [new Modifier({ slug: "fake-out-damaged", label: "Fake Out: damaged the enemy since your last turn", modifier: 1, type: "circumstance" })] : [];
    const rolled = await strike.variants[0].roll({ createMessage: true, consumeAmmo: false, ...(plusModifier.length ? { modifiers: plusModifier } : {}) });
    const total = Number(rolled?.total);
    if (!Number.isFinite(total)) return noop;
    const message = globalThis.game?.messages?.contents?.at(-1);
    const natural = naturalD20(rolled);
    const checkTotal = total + (damaged && !plusModifier.length ? 1 : 0);
    const degree = degreeOfSuccess(checkTotal, FAKE_OUT_DC, natural);
    const bonus = fakeOutBonusFor(degree, proficiencyRankOf(message));
    await markReactionUsed(combat, reactor.id, combat.round);
    let modifier = null;
    if (bonus !== 0) {
      if (typeof Modifier === "function") modifier = new Modifier({ slug: "fake-out", label: "Fake Out", modifier: bonus, type: "circumstance" });
      else console.warn(`${MODULE_ID} | #2288: game.pf2e.Modifier is unavailable: Fake Out's modifier could not be applied`);
    }
    const change = bonus > 0 ? `+${bonus} circumstance bonus` : bonus < 0 ? `${bonus} circumstance penalty` : "no modifier";
    const numbers = `Roll ${checkTotal} vs DC ${FAKE_OUT_DC} (${degree})${damaged ? ", including +1 circumstance for damaging that enemy since the last turn" : ""}.`;
    await ChatMessage.create({
      content: `<p><strong>Fake Out:</strong> ${esc(reactor.name)} rolls to Aid ${esc(attacker.name)}'s attack on ${esc(target.name)}: ${checkTotal} against DC ${FAKE_OUT_DC} (${esc(degree)}). ${esc(attacker.name)} gets ${change} on the attack roll.</p>${reactionGmNoteHtml(reactionDecisionNote(decision, numbers))}`,
    });
    return { performed: true, modifier, degree, bonus };
  } catch (err) {
    console.error(`${MODULE_ID} | #2288: Fake Out failed:`, err?.message ?? err);
    return noop;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Redirecting Shot
// ---------------------------------------------------------------------------------------------------------------------

/** The cover bonus Redirecting Shot's attack ignores: lesser (+1) and standard (+2) cover only; greater cover still applies. */
export function ignoredCoverBonus(level) {
  return level === "lesser" || level === "standard" ? COVER_BONUS[level] : 0;
}

/**
 * The degree of the ally's attack re-resolved with the Gunslinger's d20: the d20 replaces the ally's roll but the ally's own
 * modifier is kept ("uses this roll instead of their own"), against the DC without the target's lesser and standard cover.
 * `attackTotal` and `natural` are the ally's original roll; a natural 20 or 1 steps the degree as usual. Pure.
 */
export function redirectedDegree({ attackTotal, natural, d20, dc, coverBonus = 0 }) {
  return degreeOfSuccess(d20 + (attackTotal - natural), dc - coverBonus, d20);
}

/**
 * Redirecting Shot options after `attacker`'s ranged Strike on `target` missed: each ally of the attacker (a character with the
 * feat and the reaction free) that sees the target and wields a loaded, working firearm or crossbow whose first range increment
 * reaches it. The ally must be willing: the module assumes every AI-controlled ally is (a player's own roll is never reached
 * here). `ctxBase` is `attackReactionContext`'s numbers; the options add `coverBonus`, the cover the re-resolved attack ignores.
 */
export function collectRedirectingShotOptions(combat, attacker, target, ctxBase) {
  const options = [];
  try {
    if (!combat || !ctxBase?.isStrike || !ctxBase.isPhysicalRanged || !isMiss(ctxBase.outcome) || !isAiSource(attacker)) return options;
    if (!attacker?.token || !target?.token) return options;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    let coverBonus = null;
    for (const reactor of combatantAllies(combat, attacker)) {
      if (reactor.id === attacker.id || reactor.id === target.id || !reactorReady(combat, reactor, attacker)) continue;
      const rows = reactionItemsFor(reactor.actor).filter(({ def }) => def.triggers.includes("allyMissedRanged"));
      if (!rows.length || !seesCombatant(combat, reactor, target)) continue;
      const weapon = deflectingShotWeapon(reactor.actor, nearestSquares(reactor, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt))); // #4441
      if (!weapon) continue;
      coverBonus ??= ignoredCoverBonus(coverBetween(coverInputFor(combat, attacker, target))?.level);
      for (const { def, item } of rows) {
        options.push({
          reactor,
          def,
          ctx: { ...ctxBase, item, weaponId: weapon.id, weaponName: weapon.name, coverBonus, allyId: attacker.id, allyName: attacker.name, summary: `${reactor.name}: Redirecting Shot, discharge the ${weapon.name} and roll a d20 for ${attacker.name}'s missed attack on ${target.name}` },
        });
      }
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #2288: collecting Redirecting Shot failed:`, err?.message ?? err);
  }
  return options;
}

/**
 * Executes a chosen Redirecting Shot: everything is re-read now; the weapon is discharged (one round spent through the system's
 * own consumeAmmo), a d20 is rolled and posted, and the ally's attack is re-resolved with it. Returns `{ performed, outcome }`
 * where `outcome` is the new degree the Strike resolves with. The reaction is spent once the weapon was discharged. Never throws.
 */
export async function executeRedirectingShot(combat, option, attacker, target, decision = null) {
  const noop = { performed: false, outcome: null };
  try {
    const { reactor, ctx } = option;
    if (getReactionUsed(combat, reactor.id, combat.round) || reactor.isDefeated) return noop;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const weapon = deflectingShotWeapon(reactor.actor, nearestSquares(reactor, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt))); // #4441
    if (!weapon || weapon.id !== ctx.weaponId || !(await spendFirearmRound(weapon))) return noop;
    await markReactionUsed(combat, reactor.id, combat.round);
    const roll = await rollForActor(reactor.actor, new Roll("1d20")); // #2863: the gunslinger's own dice when they opted in
    const d20 = naturalD20(roll) ?? Number(roll.total);
    await roll.toMessage?.({ flavor: `${reactor.name}: Redirecting Shot (fortune), a d20 for ${attacker.name}'s attack on ${target.name}` });
    const outcome = redirectedDegree({ attackTotal: Number(ctx.rollTotal), natural: Number(ctx.natural), d20, dc: Number(ctx.dcValue), coverBonus: ctx.coverBonus ?? 0 });
    const modifier = Number(ctx.rollTotal) - Number(ctx.natural);
    const dc = Number(ctx.dcValue) - (ctx.coverBonus ?? 0);
    const numbers = `d20 ${d20} ${modifier >= 0 ? "+" : "-"} ${Math.abs(modifier)} (the ally's own modifier) = ${d20 + modifier} vs DC ${dc}${ctx.coverBonus ? ` (lesser/standard cover ignored: ${ctx.dcValue} - ${ctx.coverBonus})` : ""}: ${outcome}.`;
    await ChatMessage.create({
      content: `<p><strong>Redirecting Shot:</strong> ${esc(reactor.name)} discharges the ${esc(weapon.name)} and rolls a ${d20}, which ${esc(attacker.name)} uses instead of the original roll against ${esc(target.name)}: ${esc(outcome)}.</p>${reactionGmNoteHtml(reactionDecisionNote(decision, numbers))}`,
    });
    return { performed: true, outcome };
  } catch (err) {
    console.error(`${MODULE_ID} | #2288: Redirecting Shot failed:`, err?.message ?? err);
    return noop;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The two seams the module's Strike functions call
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Called just before the attack roll of a Strike the module rolls: offers Fake Out and returns the roll arguments to spread into
 * `variant.roll(...)`, `{ modifiers: [...] }` (the caller's own `extras.modifiers` first, then each Fake Out modifier) or `{}`.
 * Never throws.
 */
export async function preAttackAssist(combat, attacker, target, extras = null) {
  const modifiers = extras?.modifiers?.length ? [...extras.modifiers] : [];
  try {
    const options = collectFakeOutOptions(combat, attacker, target);
    if (options.length) {
      const ran = await resolveReactions(
        combat,
        { trigger: "allyAttackIncoming", mover: attacker, options },
        (chosen, decision) => executeFakeOut(combat, chosen, attacker, target, decision),
      );
      for (const r of ran) if (r.result?.modifier) modifiers.push(r.result.modifier);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2288: the pre-attack assist check failed:`, err?.message ?? err);
  }
  return modifiers.length ? { modifiers } : {};
}

/**
 * Called right after the attack roll and the other triggered reactions, with the outcome they left. Offers the after-the-roll
 * Gunslinger reactions and returns the outcome the Strike resolves with. Never throws.
 */
export async function applyAllyAssistReactions(combat, attacker, target, attackMessage, outcome, strike = null) {
  void strike;
  try {
    if (!combat || !attackMessage || !attacker || !target) return outcome;
    const ctxBase = attackReactionContext(attackMessage, outcome);
    const options = collectInstantReturnOptions(combat, attacker, target, ctxBase);
    if (options.length) {
      await resolveReactions(
        combat,
        { trigger: "targetedByAttackMiss", mover: attacker, options },
        (chosen, decision) => executeInstantReturn(combat, chosen, attacker, decision),
      );
    }
    const redirects = collectRedirectingShotOptions(combat, attacker, target, ctxBase);
    if (redirects.length) {
      const ran = await resolveReactions(
        combat,
        { trigger: "allyMissedRanged", mover: attacker, options: redirects },
        (chosen, decision) => executeRedirectingShot(combat, chosen, attacker, target, decision),
      );
      const redirected = ran.find((r) => r.result?.performed);
      if (redirected) return redirected.result.outcome;
    }
    return outcome;
  } catch (err) {
    console.error(`${MODULE_ID} | #2288: the ally-assist reaction check failed:`, err?.message ?? err);
    return outcome;
  }
}
