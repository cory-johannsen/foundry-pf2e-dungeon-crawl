// #1030: pure policy and tables for the champion reactions that hand the
// damaging enemy a choice (Glimpse of Redemption: Repent/Refuse; Iron
// Command: Kneel/Refuse). No imports and no Foundry globals so the policy
// is unit-testable and safe to import anywhere.

/**
 * Policy constants for AI enemies (and the fallback for human enemies who
 * do not answer a choice card).
 *  - glimpseEnfeeblePenalty: how much forfeited damage an enemy is willing
 *    to give up to avoid Enfeebled 2 (Refuse costs it the Enfeebled 2 plus
 *    the ally's resistance; Repent costs it the whole hit).
 *  - ironCommandKneelPenalty: how much expected mental damage an enemy is
 *    willing to take to avoid dropping Prone (a free action but it costs
 *    positioning and Stand).
 */
export const ENEMY_CHOICE_SCORES = Object.freeze({
  glimpseEnfeeblePenalty: 6,
  ironCommandKneelPenalty: 5,
});

/**
 * A creature that cannot choose (mindless, or unconscious/paralyzed/dead)
 * takes the second listed option (Refuse). Glimpse of Redemption says this
 * explicitly; Iron Command is silent, so the module applies the same default.
 * @param {{traits?: string[], conditions?: string[]}|null} enemy
 */
export function unableToChoose(enemy) {
  const traits = enemy?.traits ?? [];
  const conditions = enemy?.conditions ?? [];
  if (traits.includes("mindless")) return true;
  return ["unconscious", "paralyzed", "dead"].some((c) => conditions.includes(c));
}

/** Iron Command Refuse mental damage dice: 1d6 (1-4) ... 6d6 (19+). */
export function ironCommandDice(level) {
  const n = Number(level);
  if (!Number.isFinite(n) || n < 1) return 1;
  if (n >= 19) return 6;
  if (n >= 16) return 5;
  if (n >= 12) return 4;
  if (n >= 9) return 3;
  if (n >= 5) return 2;
  return 1;
}

/** Iron Command extra spirit damage on the champion's Strikes: 1 / 2 (9+) / 3 (16+). */
export function ironCommandExtraSpiritDamage(level) {
  const n = Number(level);
  if (n >= 16) return 3;
  if (n >= 9) return 2;
  return 1;
}

/** @returns {"repent"|"refuse"} */
export function glimpseEnemyPolicy({ forfeitedDamage = 0, unable = false } = {}) {
  if (unable) return "refuse";
  return forfeitedDamage < ENEMY_CHOICE_SCORES.glimpseEnfeeblePenalty ? "repent" : "refuse";
}

/** @returns {"kneel"|"refuse"} */
export function ironCommandEnemyPolicy({
  level = 1,
  dice = null, // #4189: an NPC's own Refuse dice (read from its item text); the champion's come from the level table
  mentalImmune = false,
  mentalResistant = false,
  unable = false,
} = {}) {
  if (unable) return "refuse";
  let expected = (Number.isFinite(dice) && dice > 0 ? dice : ironCommandDice(level)) * 3.5;
  if (mentalImmune) expected = 0;
  else if (mentalResistant) expected /= 2;
  return expected > ENEMY_CHOICE_SCORES.ironCommandKneelPenalty ? "kneel" : "refuse";
}

/** @returns {{choice: string, source: "policy"}} */
export function chooseEnemyOutcomeByPolicy({ reaction, ...inputs } = {}) {
  let choice = "refuse";
  if (reaction === "glimpse-of-redemption") choice = glimpseEnemyPolicy(inputs);
  else if (reaction === "iron-command") choice = ironCommandEnemyPolicy(inputs);
  return { choice, source: "policy" };
}
