/**
 * #1021: the rules-as-written counteract check (Player Core, "Counteracting",
 * the Counteract Table). Pure over plain numbers -- no Foundry API surface --
 * so it is independently testable.
 *
 * Counteract rank: a spell's rank, otherwise half the effect's level rounded
 * up (minimum 0). The check is `1d20 + modifier` against the target's DC (for
 * a spell, the caster's spell DC). Degree of success compares RANKS, not
 * margins: critical success counteracts a target up to 3 ranks higher than
 * the counteractor, success up to 1 higher, failure only a strictly lower
 * rank, critical failure never.
 */

import { degreeOfSuccess } from "./npc-reactions.mjs";

export function counteractRank(effect) {
  if (effect?.rank != null) return effect.rank;
  return Math.max(0, Math.ceil((effect?.level ?? 0) / 2));
}

export function counteractOutcome({ degree, counteractorRank, targetRank }) {
  if (degree === "criticalSuccess") return targetRank <= counteractorRank + 3 ? "counteracted" : "failed";
  if (degree === "success") return targetRank <= counteractorRank + 1 ? "counteracted" : "failed";
  if (degree === "failure") return targetRank < counteractorRank ? "counteracted" : "failed";
  return "failed"; // criticalFailure
}

/** `rng` is injectable (defaults to Math.random) so tests can force a
 * specific die face. The natural-20 / natural-1 step is the same one every
 * other check in the module uses (`degreeOfSuccess`). */
export function rollCounteract({ modifier, dc, counteractorRank, targetRank, rng = Math.random }) {
  const roll = Math.floor(rng() * 20) + 1;
  const total = roll + modifier;
  const degree = degreeOfSuccess(total, dc, roll);
  const counteracted = counteractOutcome({ degree, counteractorRank, targetRank }) === "counteracted";
  return { roll, total, degree, counteracted };
}

const stripHtml = (html) => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

/**
 * The counteract numbers an NPC reaction item states in its own text:
 * "counteract rank 7" / "counteract rank 7th" and "counteract modifier
 * [[/r 1d20+28 #Counteract]]{+28}" (or "counteract modifier +N"). Either may
 * be absent (`null`): Retune and Counterspell state neither.
 */
export function parseCounteractStats(html) {
  const text = stripHtml(html);
  const rank = /counteract rank (\d+)/i.exec(text)?.[1];
  const modifier =
    /\[\[\/r 1d20\s*([+-]\s*\d+)\s*#Counteract/i.exec(String(html ?? ""))?.[1] ??
    // #1078: Drench tags its inline roll with the ability's own name.
    (/counteract/i.test(text) ? /\[\[\/r 1d20\s*([+-]\s*\d+)\s*#\w+/i.exec(String(html ?? ""))?.[1] : undefined) ??
    /counteract modifier\s*([+-]\d+)/i.exec(text)?.[1];
  return {
    rank: rank != null ? Number(rank) : null,
    modifier: modifier != null ? Number(modifier.replace(/\s+/g, "")) : null,
  };
}
