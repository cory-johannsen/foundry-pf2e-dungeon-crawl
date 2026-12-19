// #1932: Death Gasp suspends the creature's bleed, death, disease, Paralyzed, poison and sleep effects and gives
// them back (durations paused) when the breath ends. The first half is pure (classification, snapshot, the
// paused-duration recreate source); the second touches the actor: it snapshots into an actor flag keyed by the
// Death Gasp effect's id, removes the items, and (see restoreSuspended) gives them back.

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
  // #2671: pf2e's _preCreate overwrites start; the marker makes the effect-start stamp put this value back (and is then removed)
  source.flags = { ...(source.flags ?? {}), [MODULE_ID]: { ...(source.flags?.[MODULE_ID] ?? {}), startStamp: true } };
  return source;
}

// ---------------------------------------------------------------------------------------------------
// Foundry-touching half

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "suspendedEffects";

const worldNow = () => globalThis.game?.time?.worldTime;
const recordsOf = (actor) => {
  const all = actor?.getFlag?.(MODULE_ID, FLAG);
  return all && typeof all === "object" ? all : {};
};
// The key is an item id (alphanumeric), never a dotted string: setFlag expands dotted keys (#1817).
const dropRecord = (actor, effectId) => actor.setFlag(MODULE_ID, FLAG, { [`-=${effectId}`]: null });
const holds = (actor, id) => Array.from(actor?.items ?? []).some((i) => i.id === id) || (actor?.itemTypes?.effect ?? []).some((i) => i.id === id);

/**
 * Entry time (#1932): after the Death Gasp `effect` exists, snapshot the creature's existing effects in the
 * entry's `suspends` categories into the actor flag (written BEFORE anything is removed, so a crash leaves a
 * restorable record), then remove them. A failed removal puts back what left (nothing is left half
 * suspended). Returns `{ suspended: names, unclassified: names, failed }`; a creature with nothing to
 * suspend writes no flag.
 */
export async function suspendMatchingEffects(actor, effect, entry) {
  const none = { suspended: [], unclassified: [], failed: false };
  const categories = entry?.suspends;
  if (!Array.isArray(categories) || !categories.length || !effect?.id) return none;
  const plan = planSuspension(Array.from(actor?.items ?? []).filter((i) => i.id !== effect.id), categories);
  if (!plan.matched.length) return { ...none, unclassified: plan.unclassified };
  const items = plan.matched.map(snapshotItem);
  const ids = plan.matched.map((i) => i.id);
  try {
    await actor.setFlag(MODULE_ID, FLAG, { [effect.id]: { entryKey: entry.key, items, unclassified: plan.unclassified } });
  } catch (err) {
    console.error(`${MODULE_ID} | #1932: recording the suspended effects failed:`, err?.message ?? err);
    return { ...none, unclassified: plan.unclassified, failed: true };
  }
  try {
    await actor.deleteEmbeddedDocuments("Item", ids);
  } catch (err) {
    console.error(`${MODULE_ID} | #1932: suspending effects failed:`, err?.message ?? err);
    // Put back whatever already left; keep the record only when that fails too (the sweep retries).
    try {
      const missing = items.filter((s) => !holds(actor, s.source._id));
      if (missing.length) await actor.createEmbeddedDocuments("Item", missing.map((s) => pausedSource(s, worldNow())), { keepId: true });
      await dropRecord(actor, effect.id);
    } catch (err2) {
      console.error(`${MODULE_ID} | #1932: putting the effects back failed; the record stays for the sweep:`, err2?.message ?? err2);
    }
    return { ...none, unclassified: plan.unclassified, failed: true };
  }
  return { suspended: plan.matched.map((i) => i.name), unclassified: plan.unclassified, failed: false };
}

/** GM-note lines for a suspension result: what could not be classified, and a removal that failed. */
export function suspensionNotes(item, result) {
  const notes = [];
  if (result?.failed) notes.push(`${item.name}: could not suspend the creature's existing effects; they are unchanged.`);
  if (result?.unclassified?.length) notes.push(`${item.name}: ${result.unclassified.join(", ")} could not be classified (no origin to read) and stays; suspend it by hand if it comes from a suspended effect.`);
  return notes;
}

/**
 * End of the breath (#1932): recreates the items snapshotted for the Death Gasp effect `effectId`, parents
 * first, with `{ keepId: true }` (parent and child references stay valid) and their durations paused, then
 * clears the record. Does nothing while the Death Gasp effect is still on the actor (its Immunity would
 * refuse them). `drop` discards the snapshot instead (the creature was defeated). A creation failure keeps
 * the record for the load-time sweep. Returns `{ restored, dropped[, failed] }`.
 */
export async function restoreSuspended(actor, effectId, { drop = false, now = worldNow() } = {}) {
  const record = recordsOf(actor)[effectId];
  if (!record || holds(actor, effectId)) return { restored: 0, dropped: false };
  if (drop) {
    await dropRecord(actor, effectId);
    return { restored: 0, dropped: true };
  }
  const sources = (record.items ?? []).filter((s) => s?.source && !holds(actor, s.source._id)).map((s) => pausedSource(s, now));
  try {
    if (sources.length) await actor.createEmbeddedDocuments("Item", sources, { keepId: true });
    await dropRecord(actor, effectId);
  } catch (err) {
    console.error(`${MODULE_ID} | #1932: giving ${actor?.name}'s suspended effects back failed; the record stays for the next sweep:`, err?.message ?? err);
    return { restored: 0, dropped: false, failed: true };
  }
  return { restored: sources.length, dropped: false };
}

/** A creature that is out of the fight: 0 Hit Points or dying. */
function isDown(actor) {
  const hp = actor?.system?.attributes?.hp?.value;
  if (typeof hp === "number" && hp <= 0) return true;
  return (actor?.itemTypes?.condition ?? []).some((c) => (c.slug ?? c.system?.slug) === "dying");
}

/**
 * World-load sweep (#1932): every record whose Death Gasp effect is no longer on the actor (the world closed
 * mid-breath, or the effect was deleted while no GM was online) is restored, or dropped for a creature that is
 * down. Returns how many records it handled. The caller checks for the active GM.
 */
export async function sweepStaleSuspended(actors, { now = worldNow() } = {}) {
  let handled = 0;
  for (const actor of Array.from(actors ?? [])) {
    if (!actor) continue;
    try {
      for (const effectId of Object.keys(recordsOf(actor))) {
        if (holds(actor, effectId)) continue;
        const r = await restoreSuspended(actor, effectId, { drop: isDown(actor), now });
        if (r.restored || r.dropped) handled += 1;
      }
    } catch (err) {
      console.warn(`${MODULE_ID} | #1932: sweeping ${actor?.name}'s suspended effects failed:`, err?.message ?? err);
    }
  }
  return handled;
}
