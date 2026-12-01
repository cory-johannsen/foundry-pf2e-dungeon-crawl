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

/**
 * `checkClass` and `intercept` are injectable for tests. `intercept(check,
 * context)` returns `null` (no change) or a partial context merged onto a
 * FRESH copy of `context`. Idempotent (`__pf2edcWrapped`). Returns true when
 * the wrapper is (already) installed.
 */
export function installCheckRollWrapper({
  checkClass = globalThis.game?.pf2e?.Check,
  intercept = () => null,
} = {}) {
  if (typeof checkClass?.roll !== "function") return false;
  if (checkClass.roll.__pf2edcWrapped) return true;
  const original = checkClass.roll;
  async function wrapped(check, context, ...rest) {
    if (inIntercept || context?.isReroll || context?.[CHECK_ROLL_ADJUSTED]) {
      return original.call(checkClass, check, context, ...rest);
    }
    let adjusted = context;
    try {
      inIntercept = true;
      const result = await intercept(check, context);
      if (result) adjusted = { ...context, ...result };
    } catch (err) {
      console.error(`${MODULE_ID} | #1034: Check.roll interception failed:`, err?.message ?? err);
    } finally {
      inIntercept = false;
    }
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
