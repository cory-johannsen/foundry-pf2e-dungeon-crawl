/**
 * #1209: the pure side of the GM curse panel -- the rows of every active curse
 * on the actors of a scene's tokens plus the party. No Foundry imports: the
 * window (ui/curse-panel-app.mjs) hands in the token documents and party
 * actors. The collector reads curse effects only (never combat state), so a
 * curse stays listed after combat ends.
 */
import { curseOf, findCurses, isUnlimitedCurse } from "./curse.mjs";

const PLURAL_UNITS = new Set(["rounds", "seconds", "minutes", "hours", "days"]);

/** "unlimited", "10 rounds", "1 minute", or "?" when the duration is unreadable. */
export function formatCurseDuration(effect) {
  if (isUnlimitedCurse(effect)) return "unlimited";
  const { value, unit } = effect?.system?.duration ?? {};
  const n = Number(value);
  if (!Number.isFinite(n) || !PLURAL_UNITS.has(unit)) return "?";
  return `${n} ${n === 1 ? unit.replace(/s$/, "") : unit}`;
}

/** "", "suppressed until round N" / "suppressed", "removable only by Wish", joined with "; ". */
export function curseStatus(curse) {
  const parts = [];
  if (curse?.suppressedUntil) {
    const round = curse.suppressedUntil.round;
    parts.push(round == null ? "suppressed" : `suppressed until round ${round}`);
  }
  if (curse?.removableOnlyBy === "wish") parts.push("removable only by Wish");
  return parts.join("; ");
}

/**
 * One row per curse effect of every token's actor and every party actor, each
 * effect once (deduped by uuid), sorted by target then source ability. A token
 * or actor that is unreadable is skipped; never throws.
 */
export function collectCurseRows({ tokens = [], partyActors = [] } = {}) {
  const actors = [];
  for (const token of Array.from(tokens ?? [])) {
    try {
      if (token?.actor) actors.push(token.actor);
    } catch {
      /* unreadable token: skipped */
    }
  }
  for (const actor of Array.from(partyActors ?? [])) if (actor) actors.push(actor);

  const rows = [];
  const seen = new Set();
  for (const actor of actors) {
    try {
      for (const effect of findCurses(actor)) {
        const key = effect.uuid ?? `${actor.id}:${effect.id}`;
        if (seen.has(key)) continue;
        const curse = curseOf(effect);
        if (!curse) continue;
        seen.add(key);
        rows.push({
          effectUuid: effect.uuid ?? null,
          effectId: effect.id ?? null,
          actorId: actor.id ?? null,
          actorUuid: actor.uuid ?? null,
          target: String(actor.name ?? "?"),
          source: String(curse.sourceAbility ?? effect.name ?? "?"),
          level: curse.counteractLevel ?? null,
          dc: curse.counteractDC ?? null,
          duration: formatCurseDuration(effect),
          status: curseStatus(curse),
          wishOnly: curse.removableOnlyBy === "wish",
        });
      }
    } catch {
      /* unreadable actor: skipped */
    }
  }
  return rows.sort((a, b) => a.target.localeCompare(b.target) || a.source.localeCompare(b.source));
}
