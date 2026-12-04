/**
 * #1095: pure arithmetic for PF2e "Drowning and Suffocating". No Foundry
 * globals beyond the actor object handed in, so it is unit-testable.
 */

/** PF2e: the first suffocation save's DC. */
export const SUFFOCATION_BASE_DC = 20;

/** Breath Control (feat slug `breath-control`, pf2e.feats-srd): "hold your
 * breath for 25 times as long as usual". */
export const BREATH_CONTROL_FACTOR = 25;

/** Rounds of air: (5 + Con modifier) x extension factor, at least 1. */
export function maxAirRounds({ conMod = 0, extensionFactor = 1 } = {}) {
  const con = Number.isFinite(conMod) ? conMod : 0;
  const factor = Number.isFinite(extensionFactor) && extensionFactor > 0 ? extensionFactor : 1;
  return Math.max(1, (5 + con) * factor);
}

/** `current - loss`, clamped at 0. */
export function subtractAir(current, loss) {
  return Math.max(0, (Number(current) || 0) - (Number(loss) || 0));
}

/** End-of-turn air loss: 1 round, or 2 when the creature attacked or cast. */
export function endOfTurnLoss(attackedOrCast) {
  return attackedOrCast ? 2 : 1;
}

/** PF2e "Drowning and Suffocating": DC 20, +5 on each check after the first. */
export function suffocationDc(checks) {
  return SUFFOCATION_BASE_DC + 5 * checks;
}

/** PF2e: 1d10 on a failed check, +1d10 on each check after the first. */
export function suffocationDamageFormula(checks) {
  return `${checks + 1}d10`;
}

/** The actor's air-extension factor (Breath Control = 25); 1 when unknown.
 * Never throws. */
export function extensionFactor(actor) {
  try {
    const feats = actor?.itemTypes?.feat ?? [];
    return feats.some((f) => (f?.slug ?? f?.system?.slug) === "breath-control") ? BREATH_CONTROL_FACTOR : 1;
  } catch {
    return 1;
  }
}
