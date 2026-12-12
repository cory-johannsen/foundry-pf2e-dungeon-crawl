/**
 * #2343: shared id-or-name resolution for linked bestiary effects. Table steps carry
 * `Compendium.pf2e.bestiary-effects.Item.<16-char id>`; older callers pass the effect's name.
 * Pure helpers, no Foundry globals.
 */
const ID_RE = /^[A-Za-z0-9]{16}$/;

/** The trailing segment of a `...Item.<id>` uuid, or the argument itself. */
export const linkedEffectKey = (uuidOrName) => String(uuidOrName ?? "").replace(/^.*\.Item\./, "");

/** Finds a pack index entry: by `_id` when the argument is a 16-char id (or an id-style uuid), else (and as the
 * fallback) by name. `index` is a Foundry Collection (iterates values) or an array. */
export function findBestiaryEntry(index, uuidOrName) {
  const key = linkedEffectKey(uuidOrName);
  const entries = Array.from(index ?? []);
  if (ID_RE.test(key)) {
    const byId = entries.find((e) => e?._id === key);
    if (byId) return byId;
  }
  return entries.find((e) => e?.name === key) ?? null;
}

/** The compendium uuid an effect item was made from (live: `sourceId`, `_stats.compendiumSource`, `flags.core.sourceId`). */
export const linkedEffectSourceOf = (effect) => effect?.sourceId ?? effect?._stats?.compendiumSource ?? effect?.flags?.core?.sourceId ?? null;

/** True when an existing effect is the linked one: its source is `uuid`, or its name is the pack entry's `name`. */
export function effectIsLinked(effect, uuid, name) {
  if (!effect) return false;
  if (uuid && linkedEffectSourceOf(effect) === uuid) return true;
  return !!name && effect.name === name;
}
