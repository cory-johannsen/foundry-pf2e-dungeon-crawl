/**
 * #2835: Stoke the Fervent's forced Strike. The text: "Affected creatures must use at least one of their actions to Strike each
 * round, if they're able (even if it means attacking an ally, object, or thin air). This lasts for 2d4 rounds." A reviewed ally-area
 * row (data/npc-ally-area-effects.json) asks for it with `forcedStrike: true`: the effect it creates carries the marker below, and a
 * module-driven creature wearing it is narrowed, on its last action of a turn it has not Struck in, to Strikes (the way
 * sustained-effects.mjs narrows a compelled creature). Pure: no Foundry globals, no imports.
 */
import { withEndsWithCombat } from "./combat-scoped-effect.mjs"; // #2878

const MODULE_ID = "pf2e-dungeon-crawl";

/** The flag (under flags[MODULE_ID]) on the created effect: `{ source: <ability name>, sourceId: <item id> }`. */
export const FORCED_STRIKE_FLAG = "forcedStrike";

/** The rule text, quoted on the GM note for a creature the module does not drive. */
export const FORCED_STRIKE_TEXT = "Affected creatures must use at least one of their actions to Strike each round, if they're able (even if it means attacking an ally, object, or thin air).";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** `source` (an effect's creation data) with the forced-Strike marker for the ability `item`. */
export function withForcedStrikeFlag(source, item) {
  return { ...source, flags: { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], [FORCED_STRIKE_FLAG]: { source: item?.name ?? null, sourceId: item?.id ?? null } } } };
}

/** `source` with `rounds` as its duration: the text rolls its own duration (2d4 rounds), where the pack effect carries a fixed one. The
 * effect's own unit-independent fields (expiry kind, sustained) are kept; the unit becomes rounds. */
export function withRolledDuration(source, rounds) {
  return withEndsWithCombat({ ...source, system: { ...source.system, duration: { ...source.system?.duration, value: rounds, unit: "rounds" } } }); // #2878: rounds are encounter time
}

/** #3044: `source` (an effect's creation data) ending at the END of the turn it runs out on: the table's `expiry: "turn-end"` (No Quarter!, Reminder of Doom:
 * "until the end of the ... next turn"), where the pack effect expires at the start (turn-start). Value, unit and sustained are the effect's own. Any
 * other `expiry` returns `source` itself, so an entry without the field keeps exactly the effect it had. */
export function withExpiry(source, expiry) {
  if (expiry !== "turn-end") return source;
  return withEndsWithCombat({ ...source, system: { ...source.system, duration: { ...source.system?.duration, expiry: "turn-end" } } }); // #2878: rounds are encounter time (the flag is kept when the effect already has it)
}

/** #1946: `source` (an effect's creation data) with its counter badge set to `value` (Prepare Fangs: the effect's FlatModifier reads `@item.badge.value`, a
 * pack default of 1, where the ability's text names the number). Anything but a positive integer returns `source` itself, so no badge is written. */
export function withBadge(source, value) {
  if (!Number.isInteger(value) || value < 1) return source;
  return { ...source, system: { ...source.system, badge: { ...source.system?.badge, type: "counter", value } } };
}

/** The forced-Strike marker on one of `actor`'s effects (`itemTypes.effect`, an Array), or null. */
export function forcedStrikeOn(actor) {
  for (const effect of Array.from(actor?.itemTypes?.effect ?? [])) {
    const marker = effect?.flags?.[MODULE_ID]?.[FORCED_STRIKE_FLAG];
    if (isObj(marker)) return marker;
  }
  return null;
}

/**
 * The candidates for a creature that may be forced to Strike. Unchanged unless the creature is `forced` (wears the marker), module-driven,
 * has not made a Strike (an attack action) this turn, has exactly one action left, and `hasReadyStrike` (a Strike it can make exists:
 * "if they're able"). Then: the Strike candidates (enemies first, in the order given); else the Strikes against allies the creature can
 * reach (`deps.allyStrikeCandidates()`, the text allows "attacking an ally"); else only End turn with one GM line ("thin air": there is
 * nothing to Strike, the action is spent). With more actions left the creature may still Stride first, so nothing is narrowed earlier.
 */
export function forcedStrikeCandidates(candidates, combatant, state, deps) {
  try {
    if (!Array.isArray(candidates)) return candidates;
    if (!state?.forced || !state.agentControlled || state.attackActionUsed || state.actionsRemaining !== 1 || !state.hasReadyStrike) return candidates;
    const strikes = candidates.filter((c) => c?.type === "strike");
    if (strikes.length) return strikes;
    let allies = [];
    try {
      allies = deps?.allyStrikeCandidates?.() ?? [];
    } catch {
      allies = [];
    }
    if (allies.length) return allies;
    deps?.report?.(`${combatant?.name ?? "The creature"} has nothing to Strike this round (Stoke the Fervent: it strikes at thin air and its turn ends).`);
    return [candidates.find((c) => c?.type === "endTurn") ?? { id: "endTurn", type: "endTurn", cost: 0, summary: "End turn" }];
  } catch {
    return candidates;
  }
}
