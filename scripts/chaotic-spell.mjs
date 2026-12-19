/**
 * #2163: Chaotic Spell (level 8 spellshape, pf2e 8.7.2): "If the next action you use is to Cast a Spell that deals acid, cold,
 * electricity, fire, or sonic damage, roll a d6. The spell's damage type changes to the type below associated with the result of
 * the roll, and each creature who is damaged by the spell takes the listed additional effect."
 *
 * This file holds the pure rules (the d6 row, the damage retype, the effect plan, the card line) and, below them, the Foundry-side
 * steps behind a `core` deps bag (`CHAOTIC_CORE` in dungeon-combat.mjs). It never imports dungeon-combat.mjs. The reviewed table and
 * the pinned feat text are in spellshape-pending.mjs / spellshape-state.mjs.
 */
import { CHAOTIC_FROM } from "./spellshape-pending.mjs";

/** The reading of "Deafened for 2 rounds": a round is 6 seconds (the same unit the Dizzying Spell rider uses). */
const DEAFENED_SECONDS_PER_ROUND = 6;

/** The row of `table` for a d6 result, or null for anything but the integers 1 to 6. */
export function rowFor(table, d6) {
  if (!Array.isArray(table) || !Number.isInteger(d6) || d6 < 1 || d6 > 6) return null;
  return table.find((r) => r?.roll === d6) ?? null;
}

/** Whether a damage instance (`{ type, persistent, precision }`) is retyped: its type is one of `from` and it is neither a persistent
 * nor a precision part (the table retypes the spell's own damage types, not a persistent or precision rider). */
export const isRetypable = (instance, from = CHAOTIC_FROM) => !!instance && from.includes(instance.type) && !instance.persistent && !instance.precision;

/** The instances with each retypable one taking the row's type. Order, dice, formula and totals are untouched; the input is not mutated. */
export function retypeInstances(instances, row, from = CHAOTIC_FROM) {
  return (instances ?? []).map((i) => (row && isRetypable(i, from) ? { ...i, type: row.type } : i));
}

/**
 * The added effect of a row as a plain description the executor runs: `{ kind: "condition", slug, value, durationSeconds? | until? }`,
 * `{ kind: "speedPenalty", feet, effectUuid }`, `{ kind: "persistent", type, formula }` or `{ kind: "none" }`. Persistent fire is a flat
 * number equal to the cast rank ("persistent fire damage equal to the spell's rank" gives no dice); an unreadable rank gives `none`.
 */
export function effectPlan(row, { castRank } = {}) {
  const e = row?.effect;
  switch (e?.kind) {
    case "condition":
      return {
        kind: "condition", slug: e.slug, value: e.value ?? null,
        ...(e.until ? { until: e.until } : {}),
        ...(e.durationRounds ? { durationSeconds: e.durationRounds * DEAFENED_SECONDS_PER_ROUND } : {}),
      };
    case "speedPenalty":
      return { kind: "speedPenalty", feet: e.feet, effectUuid: e.effectUuid };
    case "persistent":
      return Number.isInteger(castRank) && castRank >= 1 ? { kind: "persistent", type: e.type, formula: `${castRank}[persistent,${e.type}]` } : { kind: "none" };
    default:
      return { kind: "none" };
  }
}

/** The card line: the d6, the resulting type and, for a target, what it took (`applied` null/empty: it took no damage, so no effect). */
export function chaoticLine({ roll, row, target = null, applied = null } = {}) {
  const head = `Chaotic Spell: d6 ${roll}, damage becomes ${row?.type ?? "unchanged"}`;
  if (!target) return head;
  return applied ? `${head}; ${target}: ${applied}` : `${head}; ${target}: no added effect (took no damage)`;
}
