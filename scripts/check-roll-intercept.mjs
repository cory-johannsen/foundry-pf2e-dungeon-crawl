/**
 * #1034: wraps the PF2e system's own static `Check.roll` so a reaction can
 * adjust a check's DC BEFORE the dice are rolled (RAW timing, correct DC on
 * the chat card), unlike #931's retroactive AC-bonus adjustment, which stays
 * as the fallback. Pure: the Foundry-bound wiring lives in
 * check-roll-install.mjs. The wrapper never throws into the system and always
 * calls the original, with the caller's own context object left untouched.
 */
import { gritBonus, gritCheckPrep } from "./grit-and-tenacity.mjs"; // #2289
import { REROLL_DEF_IDS, better, degreeFor, saveReactionApplies, saveTraits, worse } from "./npc-reactions-saves.mjs";
import { rollContextFromCheck } from "./mythic-points.mjs";
import { UNVEIL_SECRET_FLAG, markerOf } from "./unveil-secret.mjs";
import { preRollPhysicalRanged } from "./blast-reactions.mjs"; // #2919
import { SKILL_REACTION_HANDLED_OPTION, acBonusAfterHit, isMeleeAttackOptions } from "./npc-reactions.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495

const MODULE_ID = "pf2e-dungeon-crawl";

/** PF2e system versions whose `Check.roll` shape was verified (8.5.0 live; 8.7.2 read in pf2e.mjs, #1726). */
export const VERIFIED_CHECK_ROLL_PF2E_VERSIONS = Object.freeze(["8.5.0", "8.7.2"]);

/** Context key marking a check a reaction already adjusted pre-roll. */
export const CHECK_ROLL_ADJUSTED = "pf2edcPreRollAdjusted";

/** #1403: an intercept result carrying this key cancels the roll: the wrapper returns null and never calls the original. */
export const CHECK_ROLL_CANCELLED = "pf2edcPreRollCancelled";

/** #1403: an intercept result carrying `[{ slug, label, modifier, type }]` here has each pushed onto the check as a Modifier before the original runs. */
export const CHECK_ROLL_MODIFIERS = "pf2edcPreRollModifiers";

let inIntercept = false;

/** Default bound on how long the reroll decision may hold a roll (#1035). */
export const DEFAULT_HOLD_TIMEOUT_MS = 3000;

/** Rejects (with `TIMEOUT`) when `value` does not settle within `ms`. */
function withTimeout(value, ms) {
  if (!(ms > 0)) return Promise.resolve(value);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("reroll decision timed out")), ms);
  });
  return Promise.race([Promise.resolve(value), timeout]).finally(() => clearTimeout(timer));
}

/**
 * #1035: rolls the check twice with no card (`createMessage: false`; the
 * second tagged `isReroll`), lets the decision pick the winner, and creates
 * exactly ONE chat message -- the player never sees the pre-reaction result.
 * `Check.roll` hands the UNCREATED `ChatMessagePF2e` to its 4th-argument
 * callback (verified live on 8.5.0) and returns the `Roll`; the winner's
 * message is created here once, then the caller's own callback is invoked
 * with it. Falls back to `Roll#toMessage` when no message was handed over.
 * Whatever goes wrong after the first roll, that roll's message is posted.
 */
async function rollWithReaction(original, checkClass, check, context, rest, decision) {
  const [event, userCallback] = rest;
  const held = [];
  const capture = (roll, outcome, message, ev) => {
    held.push({ roll, outcome, message, event: ev });
  };
  const requested = context.createMessage ?? true;
  const quiet = { ...context, createMessage: false };
  let first = null;
  let rerolling = false;
  async function post(entry) {
    let created = null;
    if (entry.message?.toObject && globalThis.ChatMessage?.create) {
      created = await globalThis.ChatMessage.create(entry.message.toObject());
    } else {
      await entry.roll?.toMessage?.({}, { create: requested });
    }
    if (typeof userCallback === "function") {
      await userCallback(entry.roll, entry.outcome, created ?? entry.message, entry.event ?? event);
    }
    return entry.roll;
  }
  try {
    const firstRoll = await original.call(checkClass, check, quiet, event, capture);
    first = { roll: firstRoll, ...(held.find((h) => h.roll === firstRoll) ?? held[0] ?? {}) };
    first.roll = firstRoll;
    if (decision.shouldReroll && !(await decision.shouldReroll(firstRoll, first.outcome))) return await post(first);
    await decision.onReroll?.(firstRoll);
    rerolling = true;
    held.length = 0;
    // #1117: Rewrite Fate raises the check's proficiency to mythic for the second roll only.
    const restore = decision.prepareReroll?.(check) ?? null;
    let secondRoll;
    try {
      secondRoll = await original.call(checkClass, check, { ...quiet, isReroll: true }, event, capture);
    } finally {
      restore?.();
    }
    const second = { roll: secondRoll, ...(held.find((h) => h.roll === secondRoll) ?? held[0] ?? {}) };
    second.roll = secondRoll;
    const winner = decision.pick(firstRoll, secondRoll) === secondRoll ? second : first;
    const patch = { ...(decision.flags ?? {}) };
    const note = decision.describe?.(firstRoll, secondRoll, winner.roll);
    if (note && winner.message) patch.flavor = `${winner.message.flavor ?? ""}${note}`;
    if (Object.keys(patch).length && winner.message?.updateSource) winner.message.updateSource(patch);
    const posted = await post(winner);
    // #1117: best-effort bookkeeping after the card is out; never affects the roll.
    try {
      await decision.onPosted?.(firstRoll, secondRoll, winner.roll);
    } catch (postErr) {
      console.error(`${MODULE_ID} | #1117: recording the reroll failed:`, postErr?.message ?? postErr);
    }
    return posted;
  } catch (err) {
    console.error(`${MODULE_ID} | #1035: held reroll failed, posting the first roll:`, err?.message ?? err);
    // #1117: whatever the reroll cost (a Mythic Point) is returned when it did not complete.
    if (rerolling) {
      try {
        await decision.onError?.(err);
      } catch (refundErr) {
        console.error(`${MODULE_ID} | #1117: undoing the failed reroll's cost failed:`, refundErr?.message ?? refundErr);
      }
    }
    if (first?.roll) return post(first);
    return original.call(checkClass, check, context, ...rest);
  }
}

/** #1403: pushes each descriptor onto the check as a Modifier; a failure leaves the roll as it was. */
function pushPreRollModifiers(check, modifiers, modifierClass) {
  if (!Array.isArray(modifiers) || !modifiers.length) return;
  try {
    for (const m of modifiers) {
      const mod = new modifierClass(m);
      // #3506: pf2e's push keeps an existing same-slug modifier unless the new one is strictly larger. A reactor's own
      // DISABLED item modifier (Nanite Surge's toggle, off) would win and the boost would roll disabled: drop it first.
      // An ENABLED same-slug modifier stays (no double count).
      const clash = Array.from(check.modifiers ?? []).find((x) => x?.slug === mod.slug && x.enabled === false);
      if (clash && typeof check.delete === "function") check.delete(clash);
      check.push(mod);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1403: adding the pre-roll modifier failed, rolling unchanged:`, err?.message ?? err);
  }
}

/**
 * `checkClass`, `intercept` and `rerollDecider` are injectable for tests.
 * `intercept(check, context)` returns `null` (no change) or a partial context
 * merged onto a FRESH copy of `context`. `rerollDecider(check, context)`
 * (#1035) returns `null` or `{ reroll: true, pick(first, second), shouldReroll?
 * (first), onReroll?(first), prepareReroll?(check) -> restore, onError?(err),
 * onPosted?(first, second, winner) (best effort, after the card),
 * flags?, describe?(first, second, winner) }`; see `rollWithReaction`. It is bounded by `holdTimeoutMs` (a number or a
 * function; 0 disables it) and a throw/timeout falls back to one normal roll.
 * Idempotent (`__pf2edcWrapped`). Returns true when the wrapper is (already)
 * installed.
 */
export function installCheckRollWrapper({
  checkClass = globalThis.game?.pf2e?.Check,
  intercept = () => null,
  rerollDecider = null,
  holdTimeoutMs = DEFAULT_HOLD_TIMEOUT_MS,
  enabled = () => true,
  modifierClass = globalThis.game?.pf2e?.Modifier,
} = {}) {
  if (typeof checkClass?.roll !== "function") return false;
  if (checkClass.roll.__pf2edcWrapped) return true;
  const original = checkClass.roll;
  async function wrapped(check, context, ...rest) {
    if (inIntercept || context?.isReroll || context?.[CHECK_ROLL_ADJUSTED]) {
      return original.call(checkClass, check, context, ...rest);
    }
    // #1375: GM kill switch, read on every roll; a throwing read fails open.
    let on = true;
    try {
      on = enabled() !== false;
    } catch {
      on = true;
    }
    if (!on) return original.call(checkClass, check, context, ...rest);
    let adjusted = context;
    let decision = null;
    try {
      inIntercept = true;
      const holdMs = typeof holdTimeoutMs === "function" ? holdTimeoutMs() : holdTimeoutMs;
      // A quiet roll (createMessage:false) is the module's own: never held.
      if (rerollDecider && context?.createMessage !== false && holdMs !== 0) {
        try {
          decision = await withTimeout(rerollDecider(check, context), holdMs);
        } catch (err) {
          console.warn(`${MODULE_ID} | #1035: reroll decision failed, using a single roll:`, err?.message ?? err);
        }
      }
      if (!decision?.reroll) {
        decision = null;
        try {
          const result = await intercept(check, context);
          if (result) {
            // #1403: the cancel and modifier keys are for this wrapper, never for the original.
            const { [CHECK_ROLL_CANCELLED]: cancelled, [CHECK_ROLL_MODIFIERS]: modifiers, ...patch } = result;
            if (cancelled === true) return null;
            adjusted = { ...context, ...patch };
            pushPreRollModifiers(check, modifiers, modifierClass ?? globalThis.game?.pf2e?.Modifier);
          }
        } catch (err) {
          console.error(`${MODULE_ID} | #1034: Check.roll interception failed:`, err?.message ?? err);
        }
      }
    } finally {
      inIntercept = false;
    }
    if (decision) return rollWithReaction(original, checkClass, check, context, rest, decision);
    return original.call(checkClass, check, adjusted, ...rest);
  }
  wrapped.__pf2edcWrapped = true;
  wrapped.__pf2edcOriginal = original;
  checkClass.roll = wrapped;
  return true;
}

/** Install only on a verified system version; warn and skip otherwise. */
export function installCheckRollWrapperIfVerified({
  systemVersion = globalThis.game?.system?.version,
  verified = VERIFIED_CHECK_ROLL_PF2E_VERSIONS,
  ...opts
} = {}) {
  if (!verified.includes(systemVersion)) {
    console.warn(
      `${MODULE_ID} | #1034: PF2e system ${systemVersion} is not in the verified range; Check.roll interception disabled (#931's retroactive AC-bonus path stays in effect).`,
    );
    return false;
  }
  return installCheckRollWrapper(opts);
}

const idOf = (ref) => ref?.id ?? ref?.document?.id ?? null;

/**
 * An `intercept` for AC-bonus reactions (Wing Deflection, Ghost Dodge, Swat
 * Projectile) against an attack roll. Dependencies are injected:
 *  - `getCombat()` -> the active module combat or null
 *  - `collectOptions(combat, target, attacker, ctxBase)` -> `[{reactor, def, ctx}]`
 *    (the same shared gates as #931: agent-controlled, not defeated, reaction
 *    unused this round, observed the attacker, per-row requirements)
 *  - `commit(combat, chosen, attacker)` -> marks the reaction used and
 *    announces it; awaited BEFORE the roll so the retroactive path sees the
 *    reaction as spent.
 * The reactor decides before the dice (RAW), so it uses the reaction on
 * being targeted; the highest bonus wins (a creature has one reaction).
 */
export function acBonusIntercept({ getCombat, collectOptions, commit }) {
  return async (_check, context) => {
    if (context?.type !== "attack-roll") return null;
    const slug = context.dc?.slug;
    if (slug && slug !== "ac" && slug !== "armor") return null;
    const base = Number(context.dc?.value);
    if (!Number.isFinite(base)) return null;
    const combat = getCombat();
    if (!combat) return null;
    const targetTokenId = idOf(context.target?.token);
    const attackerTokenId = idOf(context.token);
    const target = combatantForTokenId(combat, targetTokenId); // #3495: any troop segment
    const attacker = combatantForTokenId(combat, attackerTokenId);
    if (!target || !attacker) return null;
    const rollOptions = context.options ? Array.from(context.options) : [];
    const options = collectOptions(combat, target, attacker, {
      isPhysicalRanged: preRollPhysicalRanged(context, rollOptions), // #2919: a blast is physical only for a physical damage type
      isMelee: isMeleeAttackOptions(rollOptions), // #1887
      isStrike: context.action === "strike" || rollOptions.includes("action:strike") || rollOptions.includes("self:action:slug:strike"),
    }).filter((o) => o.def.kind === "acBonus" && !o.def.leapProne && !acBonusAfterHit(o.def, o.ctx?.item)); // #1880: Hit the Dirt! Leaps, so it is chosen only after the roll (its policy needs the result); #1887: so does a reaction that triggers on being hit (Retract Body)
    if (!options.length) return null;
    const chosen = options.reduce((a, b) => (b.def.acBonus > a.def.acBonus ? b : a));
    await commit(combat, chosen, attacker);
    return {
      dc: { ...context.dc, value: base + chosen.def.acBonus },
      [CHECK_ROLL_ADJUSTED]: `${chosen.reactor.id}:${chosen.def.id}`,
    };
  };
}

/**
 * #1403: an `intercept` for the skill-check half of actionInReach (Tail Lash, Wrappings Lash): a
 * creature in reach of the reactor's limb makes a skill check as an action, and the reactor Strikes
 * BEFORE the roll resolves. Dependencies are injected:
 *  - `getCombat()` -> the active module combat or null
 *  - `collectOptions(combat, roller, rollContext)` -> `[{reactor, def, ctx}]`; owns every reaction
 *    gate, including the "made as an action" marker (`rollContext` is `{ type, options, action, slug }`)
 *  - `commit(combat, chosen, roller, check, context)` -> `{ penalty, cancel }`: runs the Strike
 *    (spending the reaction); `penalty` is a `{ slug, label, modifier, type }` descriptor or null
 * One reaction per reactor, in the collector's order; a critical hit that disrupts (`cancel`) stops
 * the rest and cancels the roll. A commit that throws is skipped. A check this ran for is stamped
 * with SKILL_REACTION_HANDLED_OPTION so the chat fallback leaves it alone.
 */
export function skillCheckReactionIntercept({ getCombat, collectOptions, commit }) {
  return async (check, context) => {
    if (context?.type !== "skill-check" || context.secret) return null;
    const options = context.options ? Array.from(context.options) : [];
    if (options.includes("secret") || options.includes(SKILL_REACTION_HANDLED_OPTION)) return null;
    const combat = getCombat();
    if (!combat) return null;
    const tokenId = idOf(context.token);
    const actorId = context.actor?.id ?? null;
    const roller = Array.from(combat.combatants ?? []).find((c) => (tokenId && c === combatantForTokenId(combat, tokenId)) || (!tokenId && actorId && c.actor?.id === actorId)); // #3495
    if (!roller || roller.isDefeated) return null;
    const offered = collectOptions(combat, roller, { type: context.type, options, action: context.action ?? null, slug: check?.slug ?? null });
    const perReactor = new Map();
    for (const o of offered ?? []) if (!perReactor.has(o.reactor.id)) perReactor.set(o.reactor.id, o);
    if (!perReactor.size) return null;
    const modifiers = new Map();
    let cancel = false;
    for (const chosen of perReactor.values()) {
      try {
        const result = await commit(combat, chosen, roller, check, context);
        if (result?.penalty) modifiers.set(`${result.penalty.type}:${result.penalty.slug}`, result.penalty);
        if (result?.cancel) {
          cancel = true;
          break;
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #1403: ${chosen?.reactor?.id}'s skill-check reaction failed:`, err?.message ?? err);
      }
    }
    return {
      options: [...options, SKILL_REACTION_HANDLED_OPTION],
      ...(modifiers.size ? { [CHECK_ROLL_MODIFIERS]: [...modifiers.values()] } : {}),
      ...(cancel ? { [CHECK_ROLL_CANCELLED]: true } : {}),
    };
  };
}

/**
 * #1893: an `intercept` for the pre-roll boosts (Nanite Surge, Quick Lesson): a reactor adds a fixed bonus to a skill check
 * or an attack roll BEFORE it is rolled. Dependencies are injected:
 *  - `getCombat()` -> the active module combat or null
 *  - `collectOptions(combat, roller, { type, slug, dc, options })` -> `[{ reactor, row, item }]`; owns every reaction gate
 *  - `commit(combat, chosen, roller, check, context)` -> `{ penalty }`: spends the reaction and returns the
 *    `{ slug, label, modifier, type }` descriptor to push (null when nothing applies)
 * Only a roll with a DC is boosted; a secret check is left alone. One boost per reactor, in the collector's order;
 * a commit that throws is skipped. Returns the modifiers for the wrapper to push, or null.
 */
export function skillBoostIntercept({ getCombat, collectOptions, commit }) {
  return async (check, context) => {
    if (context?.type !== "skill-check" && context?.type !== "attack-roll") return null;
    const dc = Number(context.dc?.value);
    const options = context.options ? Array.from(context.options) : [];
    if (!Number.isFinite(dc) || context.secret || options.includes("secret")) return null;
    const combat = getCombat();
    if (!combat) return null;
    const tokenId = idOf(context.token);
    const actorId = context.actor?.id ?? null;
    const roller = Array.from(combat.combatants ?? []).find((c) => (tokenId && c === combatantForTokenId(combat, tokenId)) || (!tokenId && actorId && c.actor?.id === actorId)); // #3495
    if (!roller || roller.isDefeated) return null;
    const perReactor = new Map();
    for (const o of collectOptions(combat, roller, { type: context.type, slug: check?.slug ?? null, dc, options }) ?? []) {
      if (!perReactor.has(o.reactor.id)) perReactor.set(o.reactor.id, o);
    }
    const modifiers = new Map();
    for (const chosen of perReactor.values()) {
      try {
        const result = await commit(combat, chosen, roller, check, context);
        if (result?.penalty) modifiers.set(`${result.penalty.type}:${result.penalty.slug}`, result.penalty);
      } catch (err) {
        console.error(`${MODULE_ID} | #1893: ${chosen?.reactor?.id}'s skill boost failed:`, err?.message ?? err);
      }
    }
    return modifiers.size ? { [CHECK_ROLL_MODIFIERS]: [...modifiers.values()] } : null;
  };
}

// --- #1035: reroll / roll-twice reactions on a SYSTEM-OWNED save ------------

const SAVE_SLUGS = ["fortitude", "reflex", "will"];
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

function naturalOf(roll) {
  const d20 = (roll?.dice ?? []).find((d) => d?.faces === 20);
  const n = d20?.results?.find((r) => r?.active !== false)?.result;
  return Number.isFinite(n) ? n : null;
}

/** A roll's degree: the system's own `degreeOfSuccess` (carries rule-element
 * adjustments), else recomputed from total/DC/natural. */
function degreeOfRoll(roll, dc) {
  if (typeof roll?.degreeOfSuccess === "number") return DEGREES[roll.degreeOfSuccess] ?? null;
  return degreeFor(Number(roll?.total), Number(dc), naturalOf(roll));
}

/** Cat's Luck: "take the better result" -- the better degree, then the higher
 * total; ties keep the FIRST roll (deterministic, no coin-flip). */
function betterDegree(dc) {
  return (first, second) => {
    const a = DEGREES.indexOf(degreeOfRoll(first, dc));
    const b = DEGREES.indexOf(degreeOfRoll(second, dc));
    if (b !== a) return b > a ? second : first;
    return Number(second.total) > Number(first.total) ? second : first;
  };
}

const lowerOrFirst = (a, b) => worse(a, b);
const higherOrFirst = (a, b) => better(a, b);

/** Which reroll row takes the roll. Rows that always act (Shift Fate,
 * Distracting Frolic) outrank Cat's Luck, which acts only on a failure and so
 * would waste the choice on a success. One reaction per roll. */
function chooseRerollOption(options) {
  const rank = (o) => (o.def.id === "cats-luck" || o.def.id === "grit-and-tenacity" ? 0 : 1000) + (o.def.priority ?? 0); // #2289: Grit and Tenacity also acts only on a failure
  return [...options].sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

const fmt = (n) => (Number.isFinite(Number(n)) ? Number(n) : "?");

/**
 * #1035: the `rerollDecider` for Cat's Luck, Shift Fate and Distracting
 * Frolic on a save the SYSTEM rolls (a player's own check). Decided from
 * replicated data BEFORE any card exists; deterministic.
 *  - `collectOptions(combat, saver, event)` -> `[{reactor, def, ctx}]`
 *    (#960's `collectSaveReactionOptions`: agent-controlled, reaction unused,
 *    range, line of sight, frequency). Pre-roll the outcome is unknown, so it
 *    is asked with a placeholder failure; Cat's Luck is re-checked against
 *    the REAL first roll (`shouldReroll`) before anything is spent.
 *  - `reserve(reactor, combat)` -> marks the reaction spent locally the
 *    moment the reroll actually happens (the authoritative write is the GM's
 *    commit, relayed by a flag on the one final message).
 *  - `randomId()` -> the commit's idempotency key.
 * Returns null (one normal roll) unless a reroll reaction applies.
 */
export function rerollDeciderFor(
  combat,
  { collectOptions, reserve = () => {}, randomId = () => Math.random().toString(36).slice(2), rewriteFate = null, unveilSecret = null, skillReroll = null } = {},
) {
  const existing = existingRerollDecider(combat, { collectOptions, reserve, randomId, rewriteFate });
  return (check, context) => {
    if (!combat) return null;
    // One held decision per roll (#1612): a reroll reaction or Rewrite Fate already chosen wins.
    const chosen = existing(check, context);
    if (chosen || !(unveilSecret || skillReroll)) return chosen;
    const tokenId = idOf(context?.token);
    const actorId = context?.actor?.id ?? null;
    const roller = Array.from(combat.combatants ?? []).find((c) => (tokenId && c === combatantForTokenId(combat, tokenId)) || (!tokenId && actorId && c.actor?.id === actorId)); // #3495
    if (!roller || roller.isDefeated) return null;
    // #1893: the luck rerolls (Halfling Luck, Fate's Threads) on a skill check or a saving throw.
    const luck = skillReroll ? skillRerollDecision(combat, roller, check, context, skillReroll, randomId) : null;
    if (luck || !unveilSecret) return luck;
    return unveilSecretDecision(combat, roller, check, context, unveilSecret, randomId);
  };
}

function existingRerollDecider(combat, { collectOptions, reserve, randomId, rewriteFate }) {
  return (check, context) => {
    if (!combat) return null;
    // #1117: Rewrite Fate also covers a skill check; the reaction rows below are saves only.
    const isSave = context?.type === "saving-throw";
    if (!isSave && !(rewriteFate && context?.type === "skill-check")) return null;
    const saveSlug = isSave ? SAVE_SLUGS.find((s) => s === check?.slug || (context.domains ?? []).includes(s)) ?? null : null;
    if (isSave && !saveSlug && typeof collectOptions === "function") return null;
    const tokenId = idOf(context.token);
    const actorId = context.actor?.id ?? null;
    const saver = Array.from(combat.combatants ?? []).find((c) => (tokenId && c === combatantForTokenId(combat, tokenId)) || (!tokenId && actorId && c.actor?.id === actorId)); // #3495
    if (!saver || saver.isDefeated) return null;
    const reactionRows = isSave && saveSlug && typeof collectOptions === "function";
    const rewrite = () => (rewriteFate ? rewriteFateDecision(combat, saver, check, context, rewriteFate, randomId) : null);
    if (!reactionRows) return rewrite();
    const dc = Number(context.dc?.value);
    const traits = saveTraits(context.options ? Array.from(context.options) : []);
    const event = { outcome: "failure", total: null, natural: null, dc: Number.isFinite(dc) ? dc : undefined, saveSlug, traits, owned: true };
    const chosen = chooseRerollOption(collectOptions(combat, saver, event).filter((o) => REROLL_DEF_IDS.has(o.def.id)));
    if (!chosen) return rewrite();
    const { reactor, def, ctx } = chosen;
    const ally = !!ctx?.saverIsAllyOfReactor;
    const grit = def.id === "grit-and-tenacity"; // #2289: the second roll is always the one used
    const pick = grit
      ? (_first, second) => second
      : def.id === "cats-luck" ? betterDegree(dc) : def.id === "shift-fate" ? (ally ? higherOrFirst : lowerOrFirst) : higherOrFirst;
    const commitId = randomId();
    return {
      reroll: true,
      pick,
      shouldReroll:
        def.id === "cats-luck" || grit
          ? (first, outcome) =>
              saveReactionApplies(def.id, { ...event, outcome: outcome ?? degreeOfRoll(first, dc), total: first?.total, natural: naturalOf(first) }, ctx?.item)
          : undefined,
      prepareReroll: grit ? (check) => gritCheckPrep(check, gritBonus(def.rerollBonus)) : undefined, // #2289: +2 circumstance on the second roll
      onReroll: () => reserve(reactor, combat),
      flags: {
        [`flags.${MODULE_ID}.saveRerollReaction`]: {
          commitId,
          combatId: combat.id,
          reactorId: reactor.id,
          defId: def.id,
          saverId: saver.id,
          round: combat.round,
          saveSlug,
          dc: event.dc ?? null,
          traits,
        },
      },
      describe: (first, second, winner) => {
        const how =
          grit
            ? "rerolled with +2, the second result is used"
            : def.id === "cats-luck"
            ? "rerolled, the better result applies"
            : def.id === "shift-fate"
              ? ally
                ? "rolled twice, the higher result applies"
                : "rolled twice, the lower result applies"
              : "rolled twice, the better result applies";
        return `<p class="pf2edc-reroll-note"><em>${def.label}: ${how} (${fmt(first.total)} / ${fmt(second.total)} \u2192 ${fmt(winner.total)}).</em></p>`;
      },
    };
  };
}

const FAILED_DEGREES = new Set(["failure", "criticalFailure"]);

/**
 * #1893: the luck-reroll decision for a skill check or a saving throw (Halfling Luck rerolls its own failure,
 * Fate's Threads an ally's): held BEFORE the first roll, judged on the REAL first roll (`shouldReroll`: a failure or
 * a critical failure; a roll with no DC is never judged, so never held), and the NEW result always stands
 * ("takes the new result"). The reactor's reaction is reserved only when the reroll happens (`onReroll`); the
 * authoritative spend (the reaction, one use of the item's frequency) is committed by the active GM from the
 * `skillReroll` flag on the one final card, like #1035. One reroll per roll: the first offered option wins.
 * `skillReroll` = `{ collectOptions(combat, roller, { type, slug, dc, options }) -> [{ reactor, row, item }],
 * reserve(reactor, combat) }`. Returns null (one normal roll) when nothing applies.
 */
export function skillRerollDecision(combat, roller, check, context, skillReroll, randomId) {
  if (context?.type !== "skill-check" && context?.type !== "saving-throw") return null;
  const dc = Number(context.dc?.value);
  if (!Number.isFinite(dc)) return null;
  const chosen = skillReroll.collectOptions(combat, roller, {
    type: context.type,
    slug: check?.slug ?? null,
    dc,
    options: context.options ? Array.from(context.options) : [],
  })?.[0];
  if (!chosen) return null;
  const { reactor, row, item } = chosen;
  return {
    reroll: true,
    pick: (_first, second) => second,
    shouldReroll: (first, outcome) => FAILED_DEGREES.has(outcome ?? degreeOfRoll(first, dc)),
    onReroll: () => skillReroll.reserve(reactor, combat),
    flags: {
      [`flags.${MODULE_ID}.skillReroll`]: {
        commitId: randomId(),
        combatId: combat.id,
        reactorId: reactor.id,
        rowKey: row.key,
        itemId: item?.id ?? null,
        rollerId: roller.id,
        round: combat.round,
        type: context.type,
        dc,
      },
    },
    describe: (first, second, winner) =>
      `<p class="pf2edc-reroll-note"><em>${escapeNote(row.name)}: rerolled, the new result applies (${fmt(first.total)} / ${fmt(second.total)} \u2192 ${fmt(winner.total)}).</em></p>`,
  };
}

const escapeNote = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * #1117: the Rewrite Fate decision for an AI-controlled mythic combatant's
 * skill check or save, or null. Held BEFORE the first roll (the outcome is not
 * known yet) only when Rewrite Fate could apply to a critical failure;
 * `shouldReroll` then judges the REAL first roll (`decide`), so a roll that does
 * not qualify posts alone, with nothing spent. The new roll always wins
 * ("taking the new result"); the point is spent only when the reroll happens
 * (`onReroll`), the second roll is made at mythic proficiency
 * (`prepareReroll`), and a failed reroll refunds it (`onError`).
 * `rewriteFate` = `{ isAi(combatant), decide(rollContext, actor), spend(actor),
 * refund(actor, useId), prepare(check, actor) }`.
 */
function rewriteFateDecision(combat, combatant, check, context, rewriteFate, randomId) {
  const actor = combatant.actor;
  if (!actor || !rewriteFate.isAi(combatant)) return null;
  if (!rewriteFate.decide(rollContextFromCheck(context, check, "criticalFailure"), actor)) return null;
  const dc = Number(context.dc?.value);
  const commitId = randomId();
  let spent = null;
  return {
    reroll: true,
    pick: (_first, second) => second,
    shouldReroll: (first, outcome) => {
      const degree = outcome ?? degreeOfRoll(first, dc);
      return !!rewriteFate.decide(rollContextFromCheck(context, check, degree), actor);
    },
    onReroll: async () => {
      spent = await rewriteFate.spend(actor);
    },
    onPosted: async (first, second, winner) => {
      await rewriteFate.record?.({ actor, combatant, spent, first, second, winner });
    },
    prepareReroll: (c) => rewriteFate.prepare(c, actor),
    onError: () => rewriteFate.refund(actor, commitId),
    flags: {
      [`flags.${MODULE_ID}.rewriteFate`]: { commitId, combatId: combat.id, actorId: actor.id, round: combat.round },
    },
    describe: (first, second, winner) =>
      `<p class="pf2edc-reroll-note"><em>Rewrite Fate: rerolled with mythic proficiency, the new result applies (${fmt(first.total)} / ${fmt(second.total)} \u2192 ${fmt(winner.total)}).</em></p>`,
  };
}

/**
 * #1612: the Unveil Secret reveal. The roller carries a live marker naming a
 * dragon combatant that is not defeated and still has its reaction; the
 * dragon's side decides (an AI by policy on the roll's type, a person by a
 * Reveal/Hold prompt). Returns null (one normal roll), or -- possibly as a
 * Promise, when a person is asked -- a decision that rolls twice and keeps the
 * LOWER result (misfortune; ties keep the first). A prompt that fails or times
 * out is Hold. The reaction is reserved locally in `onReroll`; the
 * authoritative spend and the marker's end are committed by the active GM from
 * the `unveilSecretReveal` flag on the one final card (like #1035), and
 * `end` also ends the marker right away where this client may.
 * `collab` = `{ isAi(combatant), policy(rollContext), prompt(dragon, target,
 * rollContext) -> Promise<boolean>, spend(combat, dragon) -> Promise<void>,
 * reactionAvailable(combat, dragon), end(marker) -> Promise<void> }`.
 */
export function unveilSecretDecision(combat, roller, check, context, collab, randomId) {
  const marker = markerOf(roller.actor, { condition: "frightened" });
  if (!marker) return null;
  const sourceId = marker.flags?.[MODULE_ID]?.[UNVEIL_SECRET_FLAG]?.sourceCombatantId;
  const dragon = Array.from(combat.combatants ?? []).find((c) => c.id === sourceId);
  if (!dragon || dragon.isDefeated || !collab.reactionAvailable(combat, dragon)) return null;
  const rollContext = { type: context?.type ?? null, slug: check?.slug ?? null };
  const decision = () => ({
    reroll: true,
    pick: (first, second) => (Number(second?.total) < Number(first?.total) ? second : first),
    onReroll: () => collab.spend(combat, dragon),
    onPosted: () => collab.end(marker),
    flags: {
      [`flags.${MODULE_ID}.unveilSecretReveal`]: {
        commitId: randomId(),
        combatId: combat.id,
        dragonId: dragon.id,
        rollerId: roller.id,
        markerId: marker.id,
        round: combat.round,
      },
    },
    describe: (first, second, winner) =>
      `<p class="pf2edc-reroll-note"><em>Unveil Secret: the secret is revealed, rolled twice, the lower result applies (${fmt(first.total)} / ${fmt(second.total)} \u2192 ${fmt(winner.total)}).</em></p>`,
  });
  if (collab.isAi(dragon)) return collab.policy(rollContext) ? decision() : null;
  return Promise.resolve(collab.prompt(dragon, roller, rollContext))
    .then((reveal) => (reveal === true ? decision() : null))
    .catch(() => null);
}
