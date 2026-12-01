/**
 * #1034: wraps the PF2e system's own static `Check.roll` so a reaction can
 * adjust a check's DC BEFORE the dice are rolled (RAW timing, correct DC on
 * the chat card), unlike #931's retroactive AC-bonus adjustment, which stays
 * as the fallback. Pure: the Foundry-bound wiring lives in
 * check-roll-install.mjs. The wrapper never throws into the system and always
 * calls the original, with the caller's own context object left untouched.
 */
const MODULE_ID = "pf2e-dungeon-crawl";

/** PF2e system versions whose `Check.roll` shape was verified live. */
export const VERIFIED_CHECK_ROLL_PF2E_VERSIONS = Object.freeze(["8.5.0"]);

/** Context key marking a check a reaction already adjusted pre-roll. */
export const CHECK_ROLL_ADJUSTED = "pf2edcPreRollAdjusted";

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
    if (decision.shouldReroll && !(await decision.shouldReroll(firstRoll))) return await post(first);
    await decision.onReroll?.(firstRoll);
    held.length = 0;
    const secondRoll = await original.call(checkClass, check, { ...quiet, isReroll: true }, event, capture);
    const second = { roll: secondRoll, ...(held.find((h) => h.roll === secondRoll) ?? held[0] ?? {}) };
    second.roll = secondRoll;
    const winner = decision.pick(firstRoll, secondRoll) === secondRoll ? second : first;
    const patch = { ...(decision.flags ?? {}) };
    const note = decision.describe?.(firstRoll, secondRoll, winner.roll);
    if (note && winner.message) patch.flavor = `${winner.message.flavor ?? ""}${note}`;
    if (Object.keys(patch).length && winner.message?.updateSource) winner.message.updateSource(patch);
    return await post(winner);
  } catch (err) {
    console.error(`${MODULE_ID} | #1035: held reroll failed, posting the first roll:`, err?.message ?? err);
    if (first?.roll) return post(first);
    return original.call(checkClass, check, context, ...rest);
  }
}

/**
 * `checkClass`, `intercept` and `rerollDecider` are injectable for tests.
 * `intercept(check, context)` returns `null` (no change) or a partial context
 * merged onto a FRESH copy of `context`. `rerollDecider(check, context)`
 * (#1035) returns `null` or `{ reroll: true, pick(first, second), shouldReroll?
 * (first), onReroll?(first), flags?, describe?(first, second, winner) }`;
 * see `rollWithReaction`. It is bounded by `holdTimeoutMs` (a number or a
 * function; 0 disables it) and a throw/timeout falls back to one normal roll.
 * Idempotent (`__pf2edcWrapped`). Returns true when the wrapper is (already)
 * installed.
 */
export function installCheckRollWrapper({
  checkClass = globalThis.game?.pf2e?.Check,
  intercept = () => null,
  rerollDecider = null,
  holdTimeoutMs = DEFAULT_HOLD_TIMEOUT_MS,
} = {}) {
  if (typeof checkClass?.roll !== "function") return false;
  if (checkClass.roll.__pf2edcWrapped) return true;
  const original = checkClass.roll;
  async function wrapped(check, context, ...rest) {
    if (inIntercept || context?.isReroll || context?.[CHECK_ROLL_ADJUSTED]) {
      return original.call(checkClass, check, context, ...rest);
    }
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
          if (result) adjusted = { ...context, ...result };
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
    const target = combat.combatants.find((c) => c.tokenId === targetTokenId);
    const attacker = combat.combatants.find((c) => c.tokenId === attackerTokenId);
    if (!target || !attacker) return null;
    const rollOptions = context.options ? Array.from(context.options) : [];
    const options = collectOptions(combat, target, attacker, {
      isPhysicalRanged: rollOptions.includes("ranged"),
    }).filter((o) => o.def.kind === "acBonus");
    if (!options.length) return null;
    const chosen = options.reduce((a, b) => (b.def.acBonus > a.def.acBonus ? b : a));
    await commit(combat, chosen, attacker);
    return {
      dc: { ...context.dc, value: base + chosen.def.acBonus },
      [CHECK_ROLL_ADJUSTED]: `${chosen.reactor.id}:${chosen.def.id}`,
    };
  };
}
