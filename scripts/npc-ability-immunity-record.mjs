/**
 * #1817: the post-save "temporarily immune for N" window recorded on the
 * target actor, so it outlives the combat and can be read with no combat.
 * Flag shape: { "<source key>": { "<ability slug>": <worldTime expiry> } }.
 * Pure helpers over a plain flag object; imports nothing from scripts/.
 */

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "npcAbilityImmunity";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The source's token document UUID, else its actor UUID, else null. */
export function immunitySourceKey(sourceActor, sourceTokenDoc) {
  return sourceTokenDoc?.uuid || sourceActor?.uuid || null;
}

/** The recorded expiry for (source key, ability slug) on the target, or 0. */
export function readActorImmunity(targetActor, sourceKey, slug, moduleId = MODULE_ID) {
  try {
    const record = targetActor?.getFlag?.(moduleId, FLAG);
    if (!isObj(record)) return 0;
    const value = record[sourceKey]?.[slug];
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

/** A new record with the entry set and every entry expiring at or before `now` removed. */
export function withImmunityEntry(record, sourceKey, slug, expiry, now) {
  const out = {};
  const base = isObj(record) ? record : {};
  for (const [key, abilities] of Object.entries(base)) {
    if (!isObj(abilities)) continue;
    const kept = {};
    for (const [s, exp] of Object.entries(abilities)) {
      if (typeof exp === "number" && exp > now) kept[s] = exp;
    }
    if (Object.keys(kept).length) out[key] = kept;
  }
  out[sourceKey] = { ...(out[sourceKey] ?? {}), [slug]: expiry };
  return out;
}
