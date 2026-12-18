/**
 * #2390: the pure pieces of coupled and trait-conditional conditions for the reviewed save-override table
 * (npc-save-overrides-table.mjs). A table condition may carry `requiresTrait` / `excludesTrait` (Regal Shriek's
 * "Animals are Slowed", Radiant Wings' "if the creature is unholy"), and a degree may carry `after` (Fascinating
 * Display's "once the fascination ends, Sickened 1"). No imports: a leaf that dungeon-combat and combat-leaves-2 call.
 */

/** The creature's traits as a Set, or null when they cannot be read. A prepared actor exposes `actor.traits` (a Set);
 * source data only `system.traits.value` (an Array); both are merged when both exist. Unreadable reads as null, never
 * as "no traits", so a gate can fail closed. */
export function actorTraitSet(actor) {
  const out = new Set();
  let readable = false;
  const live = actor?.traits;
  if (live && typeof live[Symbol.iterator] === "function" && typeof live !== "string") {
    for (const t of live) out.add(String(t));
    readable = true;
  }
  const source = actor?.system?.traits?.value;
  if (Array.isArray(source)) {
    for (const t of source) out.add(String(t));
    readable = true;
  }
  return readable ? out : null;
}

/** The conditions to apply to `actor`: a gated condition is dropped unless its gate is met, and one whose traits
 * cannot be read is dropped too (the ungated base is still applied). Gate fields are stripped from what is returned.
 * A list with no gates comes back as it is. */
export function conditionsForTarget(conditions, actor) {
  if (!Array.isArray(conditions) || !conditions.some((c) => c?.requiresTrait || c?.excludesTrait)) return conditions;
  const traits = actorTraitSet(actor);
  const out = [];
  for (const c of conditions) {
    if (!c?.requiresTrait && !c?.excludesTrait) {
      out.push(c);
      continue;
    }
    if (!traits) continue;
    if (c.requiresTrait && !traits.has(c.requiresTrait)) continue;
    if (c.excludesTrait && traits.has(c.excludesTrait)) continue;
    const { requiresTrait: _r, excludesTrait: _e, ...plain } = c;
    out.push(plain);
  }
  return out;
}

/** The conditions a degree applies once its own `slug` condition ends; [] when it has none for that slug. */
export function thenConditionsFor(degree, slug) {
  return degree?.after?.slug === slug && Array.isArray(degree.after.conditions) ? degree.after.conditions.map((c) => ({ ...c })) : [];
}

/** Applies the rider conditions of an ended expiry entry to `actor`: a plain increase, the same way a fresh untimed
 * condition lands. Never throws; a rider that cannot be applied is logged, the rest still go on. */
export async function applyRiderConditions(actor, riders) {
  if (!actor || !Array.isArray(riders)) return;
  for (const c of riders) {
    try {
      if (c.value == null) await actor.increaseCondition?.(c.slug);
      else await actor.increaseCondition?.(c.slug, { value: c.value });
    } catch (err) {
      console.error(`pf2e-dungeon-crawl | #2390: applying ${c.slug} after the condition ended failed:`, err?.message ?? err);
    }
  }
}

/** `{ then }` for a tracked expiry entry of `slug` when the degree has an `after` rider for it, else `{}`. */
export function withThenConditions(degree, slug) {
  const then = thenConditionsFor(degree, slug);
  return then.length ? { then } : {};
}
