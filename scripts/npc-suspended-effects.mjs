// #1932: Death Gasp suspends the creature's bleed, death, disease, Paralyzed, poison and sleep effects and gives
// them back (durations paused) when the breath ends. This half is pure: classification, snapshot and the
// paused-duration recreate source. No Foundry globals.

export const SUSPEND_CATEGORIES = ["bleed", "death", "disease", "paralyzed", "poison", "sleep"];

/** Seconds per duration unit, the system's own table (pf2e 8.7.2 `Xl`). */
const UNIT_SECONDS = { rounds: 6, minutes: 60, hours: 3600, days: 86400 };
const TRAIT_CATEGORIES = ["death", "disease", "poison", "sleep"];
const TRAITED_TYPES = ["affliction", "effect", "condition"];

const slugOf = (item) => item?.slug ?? item?.system?.slug ?? null;
const parentIdOf = (item) => item?.system?.references?.parent?.id ?? null;

/**
 * Which suspend category `item` falls in: `{ category }`, `{ unclassified: true }` for a bare unconscious
 * condition (no origin or traits to read; only when sleep is on the list), or null when it is not in
 * `categories` or not relevant. Order: Paralyzed; persistent bleed/poison; origin traits.
 */
export function classifyItem(item, categories) {
  const allowed = (c) => categories.includes(c);
  const type = item?.type;
  const slug = slugOf(item);
  if (type === "condition" && slug === "paralyzed") return allowed("paralyzed") ? { category: "paralyzed" } : null;
  if (type === "condition" && slug === "persistent-damage") {
    const damageType = item.system?.persistent?.damageType;
    return (damageType === "bleed" || damageType === "poison") && allowed(damageType) ? { category: damageType } : null;
  }
  if (TRAITED_TYPES.includes(type)) {
    const traits = item.system?.traits?.value ?? [];
    const hit = TRAIT_CATEGORIES.find((c) => traits.includes(c) && allowed(c));
    if (hit) return { category: hit };
    if (type === "condition" && slug === "unconscious" && allowed("sleep") && !traits.some((t) => TRAIT_CATEGORIES.includes(t))) return { unclassified: true };
  }
  return null;
}

/**
 * The items to suspend: every classified item plus its condition children (`system.references.parent.id`,
 * transitively), parents before children; and the names of unclassifiable items that stay (a bare unconscious
 * condition whose parent was not matched is not listed twice with a matched parent's child).
 */
export function planSuspension(items, categories) {
  const all = Array.from(items ?? []);
  const matched = [];
  const seen = new Set();
  const unclassified = [];
  for (const item of all) {
    const c = classifyItem(item, categories);
    if (c?.category) { matched.push(item); seen.add(item.id); }
  }
  // Children travel with their parent: breadth-first so parents stay ahead of children.
  for (let i = 0; i < matched.length; i += 1) {
    for (const item of all) {
      if (!seen.has(item.id) && parentIdOf(item) === matched[i].id) { matched.push(item); seen.add(item.id); }
    }
  }
  for (const item of all) {
    if (seen.has(item.id)) continue;
    if (classifyItem(item, categories)?.unclassified) unclassified.push(item.name);
  }
  return { matched, unclassified };
}

/** `{ source, remainingSeconds }`: the item's full data and its remaining seconds (null when unlimited or unreadable). */
export function snapshotItem(item) {
  let remaining = null;
  try {
    const r = item.remainingDuration?.remaining;
    remaining = typeof r === "number" && Number.isFinite(r) ? r : null;
  } catch {
    remaining = null;
  }
  return { source: item.toObject(), remainingSeconds: remaining };
}

/**
 * The recreate source for a snapshot at world time `now`, with `system.start.value` set so exactly
 * `remainingSeconds` is left (the clock was paused while suspended). A source with no finite duration, or no
 * known remaining time, comes back as snapshotted. Never mutates the snapshot.
 */
export function pausedSource(snapshot, now) {
  const source = JSON.parse(JSON.stringify(snapshot.source));
  const d = source.system?.duration;
  const unitSeconds = UNIT_SECONDS[d?.unit];
  const remaining = snapshot.remainingSeconds;
  if (!unitSeconds || !(d.value > 0) || typeof remaining !== "number" || !Number.isFinite(remaining) || !Number.isFinite(now)) return source;
  const total = d.value * unitSeconds;
  const left = Math.min(total, Math.max(0, remaining));
  source.system.start = { ...(source.system.start ?? { initiative: null }), value: now - (total - left) };
  return source;
}
