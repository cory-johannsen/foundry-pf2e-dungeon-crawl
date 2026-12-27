/**
 * #2727: a combat-independent expiry for a timed condition an NPC ability applies ("Confused for 1 minute"). In a combat the condition is tracked in the
 * combat flag `npcAbilityExpiry` (round and turn limits, #911/#915; and a world-clock limit swept on `updateWorldTime`, #1350 npc-condition-clock.mjs); outside
 * one nothing tracked it and the GM was left to remove it by hand. This is the other store, chosen at application time: the actor flag `npcConditionExpiry`,
 * a list of `{ slug, itemId, expiresAtWorldTime, source }`, swept by the active GM on `updateWorldTime` and once at `ready` (to end what lapsed while the world was
 * closed). The actor flag survives a reload; a combat that starts while an entry is live needs no migration (it is world time only).
 *
 * A condition is in exactly one store: this one only when no combat holds the actor (no combat, or a creature outside it). Only a positive numeric
 * `durationSeconds` is recorded; the turn markers (`untilNextTurn`, `actorNextTurnEnd`, ...) cannot be expressed without a combat and record nothing.
 * Modelled on drain-decay.mjs (an actor flag swept on `updateWorldTime`). Imports nothing, so dungeon-combat.mjs, module.mjs and blindheim-light.mjs can all
 * use it (#2388).
 *
 * NAMED LIMITS: the scan covers the world actors and the token actors of every scene (an unlinked token's flag lives on its synthetic actor); a condition the
 * GM raised or lowered by hand in between is deleted whole at expiry (the recorded item), and one deleted by hand drops its entry silently.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
export const CONDITION_EXPIRY_FLAG = "npcConditionExpiry";
const TAG = `${MODULE_ID} | #2727:`;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const worldNow = () => globalThis.game?.time?.worldTime ?? 0;

/** The entries on `actor`'s flag: only well-formed ones, an unreadable flag reads as none. Never throws. */
export function conditionExpiryEntries(actor) {
  try {
    const raw = actor?.getFlag?.(MODULE_ID, CONDITION_EXPIRY_FLAG);
    return Array.isArray(raw) ? raw.filter((e) => e && typeof e.slug === "string" && isNum(e.expiresAtWorldTime)) : [];
  } catch {
    return [];
  }
}

/** Whether `actor` has a recorded expiry for the condition `slug`. */
export const hasConditionExpiry = (actor, slug) => conditionExpiryEntries(actor).some((e) => e.slug === slug);

/** Writes the whole list (an empty list is an empty-form write through setFlag, never an unset: #3517). */
const writeEntries = (actor, entries) => actor.setFlag(MODULE_ID, CONDITION_EXPIRY_FLAG, entries);

/** Records `entry` on `actor`, replacing an earlier entry for the same condition slug (a re-application restarts the clock). */
export async function recordConditionExpiry(actor, entry) {
  const rest = conditionExpiryEntries(actor).filter((e) => e.slug !== entry.slug);
  await writeEntries(actor, [...rest, { slug: entry.slug, itemId: entry.itemId ?? null, expiresAtWorldTime: entry.expiresAtWorldTime, source: entry.source ?? null }]);
}

/** Whether `combat` holds `target` (a combatant) as one of its combatants. */
export function combatHoldsCombatant(combat, target) {
  try {
    if (!combat || !target?.id) return false;
    return Array.from(combat.combatants ?? []).some((c) => c?.id === target.id);
  } catch {
    return false;
  }
}

/**
 * The call-through of `applyConditionWithReactions`: after `applyNpcAbilityCondition` (`applied`, its boolean) put `condition` on `target.actor`, records its
 * expiry on the actor when no combat holds `target` and the condition has a positive numeric `durationSeconds`. `applied` must be exactly `true` (a
 * condition that was already there is not this call's to end). Resolves true when an entry was written. Never throws.
 */
export async function recordExpiryOutsideCombat(combat, target, condition, applied, { source = null, now = worldNow() } = {}) {
  try {
    if (applied !== true || combatHoldsCombatant(combat, target)) return false;
    const seconds = condition?.durationSeconds;
    if (!isNum(seconds) || seconds <= 0) return false;
    const actor = target?.actor;
    if (!actor) return false;
    const itemId = actor.getCondition?.(condition.slug)?.id ?? null;
    await recordConditionExpiry(actor, { slug: condition.slug, itemId, expiresAtWorldTime: now + seconds, source });
    return true;
  } catch (err) {
    console.error(`${TAG} recording ${condition?.slug}'s expiry on ${target?.actor?.name ?? "the creature"} failed:`, err?.message ?? err);
    return false;
  }
}

const nameOf = (actor) => actor?.name ?? "the creature";
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);
const itemOf = (actor, id) => {
  try {
    const found = actor?.items?.get?.(id);
    if (found) return found;
    return Array.from(actor?.itemTypes?.condition ?? []).find((i) => i?.id === id) ?? null;
  } catch {
    return null;
  }
};

async function sweepOne(actor, now, deps, tally) {
  const entries = conditionExpiryEntries(actor);
  if (!entries.length) return;
  const keep = [];
  for (const entry of entries) {
    if (entry.expiresAtWorldTime > now) { keep.push(entry); continue; }
    const item = entry.itemId ? itemOf(actor, entry.itemId) : null;
    if (!item) { tally.dropped += 1; continue; } // the GM removed it by hand: nothing to end
    try {
      await item.delete();
      tally.ended += 1;
      try { await deps.whisper?.(`<p>${esc(entry.slug)} ends on ${esc(nameOf(actor))}${entry.source ? ` (${esc(entry.source)})` : ""}.</p>`); } catch { /* a failed whisper never blocks */ }
    } catch (err) {
      console.error(`${TAG} ending ${entry.slug} on ${nameOf(actor)} failed; trying again at the next tick:`, err?.message ?? err);
      keep.push(entry);
    }
  }
  if (keep.length !== entries.length) await writeEntries(actor, keep);
}

/**
 * Ends every recorded condition due at `now` on `actors` (each once). `deps`: `isGm()` (the active GM only), `whisper(html)`. Resolves `{ ended, dropped }`
 * (conditions deleted, entries dropped because the item was already gone). Never throws: a failing write is logged and skipped.
 */
export async function sweepConditionExpiry(actors, now, deps = {}) {
  const tally = { ended: 0, dropped: 0 };
  try {
    if (!(deps.isGm ?? (() => globalThis.game?.users?.activeGM?.isSelf === true))()) return tally;
  } catch { return tally; }
  const seen = new Set();
  for (const actor of actors ?? []) {
    if (!actor || seen.has(actor)) continue;
    seen.add(actor);
    try {
      await sweepOne(actor, now, deps, tally);
    } catch (err) {
      console.error(`${TAG} the expiry sweep of ${nameOf(actor)} failed:`, err?.message ?? err);
    }
  }
  return tally;
}

/** The actors to scan: the world actors plus the token actors of every scene (an unlinked token's actor carries its own flag), each once. */
export function liveExpiryActors() {
  const out = new Set();
  try {
    for (const a of globalThis.game?.actors ?? []) out.add(a);
    for (const scene of globalThis.game?.scenes ?? []) for (const t of scene?.tokens ?? []) if (t?.actor) out.add(t.actor);
  } catch { /* unreadable: scan what was read */ }
  return [...out];
}

/**
 * Registers the sweep on `updateWorldTime` (the hook's first argument is the new world time) and once at `ready`. module.mjs calls this through safeRegister;
 * `deps` ({ isGm, actors, whisper, now }) default to the live world. Nothing is read from `game` at registration.
 */
export function registerConditionExpiryHooks(hooks = globalThis.Hooks, deps = {}) {
  const run = async (now) => {
    try {
      await sweepConditionExpiry((deps.actors ?? liveExpiryActors)(), now, deps);
    } catch (err) {
      console.error(`${TAG} the condition expiry sweep failed:`, err?.message ?? err);
    }
  };
  hooks.on("updateWorldTime", (worldTime) => run(isNum(worldTime) ? worldTime : (deps.now ?? worldNow)()));
  hooks.once("ready", () => run((deps.now ?? worldNow)()));
}
