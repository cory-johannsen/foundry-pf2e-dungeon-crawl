// #1743: the setup flags of a timed self-state (Ectoplasmic Form's AC and temporary HP) a creature's own items do not
// already supply. The Wyrmwraith's action item carries always-on `ActiveEffectLike add flags.system.<name>` rules, so
// PF2e derives those flags itself; writing the same value on top made the effect read double (AC 86, 200 temporary HP).

import { clearFlag } from "./clear-flag.mjs"; // #3517

const rulePaths = (item) => (Array.isArray(item?.system?.rules) ? item.system.rules : [])
  .filter((rule) => rule?.key === "ActiveEffectLike" && rule.mode === "add" && typeof rule.path === "string")
  .map((rule) => rule.path);

/** The names among `names` that some item of `actor` already adds to its flags (`flags.system.<name>`, the alias the pack rules use). */
export function itemSuppliedFlagNames(actor, names) {
  const paths = new Set([...(actor?.items ?? [])].flatMap(rulePaths));
  return new Set(names.filter((name) => paths.has(`flags.system.${name}`)));
}

/** `flags` less the ones the actor's items supply; a stale stored copy of a supplied flag (an earlier run's write) is cleared. */
export async function ownSetupFlags(actor, flags, scope) {
  const supplied = itemSuppliedFlagNames(actor, Object.keys(flags));
  for (const name of supplied) {
    if (actor.getFlag?.(scope, name) !== undefined) await clearFlag(actor, scope, name);
  }
  return Object.fromEntries(Object.entries(flags).filter(([name]) => !supplied.has(name)));
}
