/**
 * #1117: Mythic Point tracking for AI mythic characters. The counter is the
 * PF2e system's own `actor.system.resources.mythicPoints = { value, max }`
 * (read in pf2e 8.5.0: a CHARACTER has max 3 when the campaign mythic setting
 * is on and it owns a `calling`-category feat, else 0; value defaults to 0).
 * No module-owned counter. Only character actors with `max > 0` are mythic
 * here; an NPC's pool (max 3 from the `mythic` trait) is never spent by this
 * module. Writes go through `actor.update` on the same path the system's own
 * `updateResource("mythic-points", v)` uses, clamped to 0..max.
 */

const PATH = "system.resources.mythicPoints.value";

/** `{ value, max }` for a mythic character (value clamped to 0..max), else null. */
export function mythicPoints(actor) {
  if (actor?.type !== "character") return null;
  const res = actor.system?.resources?.mythicPoints;
  const max = Number(res?.max);
  if (!Number.isFinite(max) || max <= 0) return null;
  const raw = Number(res?.value);
  const value = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), max) : 0;
  return { value, max };
}

/** True for a character actor that has a Mythic Point pool (max > 0). */
export function isMythicCharacter(actor) {
  return mythicPoints(actor) !== null;
}

/** Whether `actor` is a mythic character holding at least `n` (a positive integer) points. */
export function canSpendMythic(actor, n) {
  if (!Number.isInteger(n) || n < 1) return false;
  const pts = mythicPoints(actor);
  return !!pts && pts.value >= n;
}

async function writeValue(actor, { before, after }) {
  if (after === before) return;
  await actor.update({ [PATH]: after });
}

/**
 * Spends `n` points (clamped at 0 -- callers gate with `canSpendMythic`).
 * Resolves `{ before, after }`, or null for a non-mythic actor (no write). A
 * failed write rejects and nothing was spent.
 */
export async function spendMythic(actor, n, { reason = null } = {}) {
  const pts = mythicPoints(actor);
  if (!pts || !Number.isInteger(n) || n < 1) return null;
  const before = pts.value;
  const after = Math.max(0, before - n);
  await writeValue(actor, { before, after });
  void reason;
  return { before, after };
}

/** `useId`s whose point was already returned (in-memory, per session). */
const refunded = new Set();

/** Test seam. */
export function resetMythicRefunds() {
  refunded.clear();
}

/**
 * Gains `n` points (clamped at max). A `useId` already gained once is
 * ignored (`{ before, after, duplicate: true }`, no write) so a refund can
 * never double-credit; the id is recorded only after the write succeeds.
 * Null for a non-mythic actor.
 */
export async function gainMythic(actor, n, { reason = null, useId = null } = {}) {
  const pts = mythicPoints(actor);
  if (!pts || !Number.isInteger(n) || n < 1) return null;
  const key = useId ? `${actor.id ?? ""}:${useId}` : null;
  if (key && refunded.has(key)) return { before: pts.value, after: pts.value, duplicate: true };
  const before = pts.value;
  const after = Math.min(pts.max, before + n);
  await writeValue(actor, { before, after });
  if (key) refunded.add(key);
  void reason;
  return { before, after };
}


// --- Rewrite Fate ------------------------------------------------------------
//
// Rule text (pf2e 8.5.0, actionspf2e `rewrite-fate`, free action, fortune +
// mythic): "Trigger You roll a skill check or saving throw and don't like the
// result. ... You expend a Mythic Point and reroll the check or save with
// mythic proficiency, taking the new result." So the reroll is made WITH mythic
// proficiency (10 + level; 10 under proficiency-without-level -- the figure
// Check.rerollFromMessage uses for its `mythic-points` resource) and the NEW
// result stands (no keep-higher). The module rolls it through the #1035 hold
// (check-roll-intercept.mjs): the first roll is quiet, the second is made after
// the proficiency modifier is raised, and one card posts with the winner -- so
// the caller that reads the returned roll (module saves) sees the final degree.
// NEEDS LIVE VERIFICATION: mutating the proficiency Modifier then
// check.calculateTotal() changes the second roll (a reroll skips
// calculateTotal(options), so the edit survives), and which roll options the
// system sets for a damaging save.

const REWRITE_FATE_SLUG = "rewrite-fate";
const REWRITE_FATE_TYPES = new Set(["skill-check", "saving-throw"]);
/** Roll options of a save whose failure hurts (damage, incapacitation, area). */
const SAVE_STAKES_OPTIONS = new Set(["damaging-effect", "incapacitation", "item:trait:incapacitation", "area-effect"]);

const enabledProficiency = (check) =>
  (check?.modifiers ?? []).find((m) => m?.type === "proficiency" && m.enabled !== false && !m.ignored) ?? null;

/**
 * The fields Rewrite Fate reads from a `Check.roll(check, context)` call, the
 * first roll's `outcome` (a degree string) and the CheckModifier. Null when
 * there is no context.
 */
export function rollContextFromCheck(context, check, outcome) {
  if (!context || typeof context !== "object") return null;
  return {
    type: context.type ?? null,
    outcome: outcome ?? null,
    isReroll: context.isReroll === true,
    action: context.action ?? null,
    damaging: context.damaging === true,
    options: context.options ? Array.from(context.options) : [],
    hasProficiency: !!enabledProficiency(check),
  };
}

/** Whether the actor owns the Rewrite Fate ability item. */
export function hasRewriteFate(actor) {
  const owned = [...(actor?.itemTypes?.action ?? []), ...(actor?.itemTypes?.feat ?? []), ...(actor?.items?.contents ?? actor?.items ?? [])];
  return owned.some((i) => i?.slug === REWRITE_FATE_SLUG);
}

/**
 * A mythic character with a point and the ability, rolling a skill check or
 * save that has not been rerolled and carries a proficiency modifier to
 * raise. (A Perception check is not a skill check.)
 */
export function rewriteFateEligible({ actor, rollContext }) {
  if (!rollContext || !REWRITE_FATE_TYPES.has(rollContext.type)) return false;
  if (rollContext.isReroll || !rollContext.hasProficiency) return false;
  return canSpendMythic(actor, 1) && hasRewriteFate(actor);
}

/**
 * Deterministic: a critical failure always; a failure only when it matters --
 * a save against a damaging, area or incapacitating effect, or a skill check
 * made for a deliberate action (`context.action`; the failure wastes it).
 * Never on a success.
 */
export function decideRewriteFate(rollContext, actor) {
  if (!rewriteFateEligible({ actor, rollContext })) return false;
  if (rollContext.outcome === "criticalFailure") return true;
  if (rollContext.outcome !== "failure") return false;
  if (rollContext.type === "saving-throw") {
    return rollContext.damaging || rollContext.options.some((o) => SAVE_STAKES_OPTIONS.has(o));
  }
  return !!rollContext.action;
}

/**
 * Raises the check's proficiency modifier to mythic (10 + level, or 10 under
 * proficiency-without-level) and recalculates its total; returns a `restore()`
 * that undoes it, or null when there is no enabled proficiency modifier.
 */
export function applyMythicProficiency({ check, actor, pwol = false }) {
  const prof = enabledProficiency(check);
  if (!prof) return null;
  const saved = { modifier: prof.modifier, label: prof.label };
  prof.modifier = 10 + (pwol ? 0 : Number(actor?.level) || 0);
  prof.label = "Mythic";
  check.calculateTotal?.();
  return () => {
    prof.modifier = saved.modifier;
    prof.label = saved.label;
    check.calculateTotal?.();
  };
}

/** Spends the one point a Rewrite Fate reroll costs; `{ before, after }`. A failed write throws. */
export function commitRewriteFate({ actor }) {
  return spendMythic(actor, 1, { reason: "Rewrite Fate" });
}

/** Returns the point of a Rewrite Fate reroll that did not complete (once per use id). */
export function refundRewriteFate({ actor, useId = null }) {
  return gainMythic(actor, 1, { reason: "Rewrite Fate refund", useId });
}

// --- Calling-specific point gains -------------------------------------------
//
// data/mythic-point-gains.json lists in-play gain triggers by feat slug; only
// entries whose rule text was read from the installed pf2e feats pack are
// seeded (avenger-of-envy: "The first time each day you critically fail a
// skill check or saving throw, you gain 1 Mythic Point."). A `createChatMessage`
// hook on the active GM client reads the outcome of check/save cards of
// AI-controlled mythic actors and calls `gainMythic` once per trigger window.
// The window (per actor and slug) is the actor flag
// `flags.pf2e-dungeon-crawl.mythicGainUsed = { [slug]: <worldTime> }`, cleared
// by the module's rest flow (`refillMythicPoints`).

const GAIN_MODULE_ID = "pf2e-dungeon-crawl";
const GAIN_TRIGGERS = new Set(["firstCritFailPerDay"]);
const GAIN_KINDS = { check: ["skill-check"], save: ["saving-throw"], "check|save": ["skill-check", "saving-throw"] };
export const MYTHIC_GAIN_FLAG = "mythicGainUsed";

/** Validates the raw table and returns its entries; throws on any malformed entry. */
export function loadGainTable(raw) {
  if (!raw || !Array.isArray(raw.entries)) throw new Error("mythic gain table: `entries` must be an array");
  const seen = new Set();
  for (const entry of raw.entries) {
    if (!entry || typeof entry !== "object") throw new Error("mythic gain table: entry is not an object");
    if (typeof entry.slug !== "string" || !entry.slug) throw new Error("mythic gain table: entry needs a slug");
    if (seen.has(entry.slug)) throw new Error(`mythic gain table: duplicate slug ${entry.slug}`);
    seen.add(entry.slug);
    if (!GAIN_TRIGGERS.has(entry.trigger)) throw new Error(`mythic gain table: unknown trigger ${entry.trigger} (${entry.slug})`);
    if (!Number.isInteger(entry.amount) || entry.amount < 1) throw new Error(`mythic gain table: bad amount for ${entry.slug}`);
    if (!(entry.kind in GAIN_KINDS)) throw new Error(`mythic gain table: unknown kind ${entry.kind} (${entry.slug})`);
  }
  return raw.entries;
}

const usedWindows = (actor) => actor?.getFlag?.(GAIN_MODULE_ID, MYTHIC_GAIN_FLAG) ?? {};
/** `actorId:slug` windows reserved in memory while a gain is in flight / already granted. */
const reservedWindows = new Set();

/** Test seam (the rest flow clears reservations through `clearGainWindows`). */
export function resetGainWindows() {
  reservedWindows.clear();
}

/**
 * The gain `{ slug, amount }` this check/save card earns `actor`, or null:
 * a mythic character owning a table feat whose trigger matches the card's
 * outcome and roll kind, with that day's window still unused.
 */
export function evaluateGain({ actor, message, table, now: _now }) {
  if (!actor || !message || !Array.isArray(table) || !table.length || !isMythicCharacter(actor)) return null;
  const context = message.flags?.pf2e?.context;
  if (!context) return null;
  const used = usedWindows(actor);
  const owned = new Set([...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])].map((i) => i?.slug));
  for (const entry of table) {
    if (!owned.has(entry.slug)) continue;
    if (!GAIN_KINDS[entry.kind].includes(context.type)) continue;
    if (entry.trigger === "firstCritFailPerDay" && context.outcome !== "criticalFailure") continue;
    if (entry.slug in used || reservedWindows.has(`${actor.id}:${entry.slug}`)) continue;
    return { slug: entry.slug, amount: entry.amount };
  }
  return null;
}

/**
 * Handles one created chat message: grants the table's points once per
 * window. `deps`: `table`, `actorOf(message)`, `isAiActor(actor)`,
 * `isActiveGm()`, `now()`, `onGain({ actor, slug, amount, before, after })`.
 * Never throws; a failed point write leaves the window open.
 */
export async function handleOutcomeMessage(message, deps = {}) {
  try {
    if (deps.isActiveGm && !deps.isActiveGm()) return;
    if (!message?.flags?.pf2e?.context) return;
    const actor = deps.actorOf?.(message) ?? null;
    if (!actor || (deps.isAiActor && !deps.isAiActor(actor))) return;
    const now = deps.now?.() ?? null;
    const gain = evaluateGain({ actor, message, table: deps.table, now });
    if (!gain) return;
    const key = `${actor.id}:${gain.slug}`;
    reservedWindows.add(key);
    let result;
    try {
      result = await gainMythic(actor, gain.amount, { reason: `gain: ${gain.slug}` });
      await actor.setFlag(GAIN_MODULE_ID, MYTHIC_GAIN_FLAG, { ...usedWindows(actor), [gain.slug]: now ?? true });
    } catch (err) {
      reservedWindows.delete(key);
      throw err;
    }
    if (result) await deps.onGain?.({ actor, slug: gain.slug, amount: gain.amount, before: result.before, after: result.after });
  } catch (err) {
    console.error(`${GAIN_MODULE_ID} | #1117: mythic point gain failed:`, err?.message ?? err);
  }
}

/**
 * Registers the live gain hook (module.mjs, one line): loads the reviewed
 * table on the GM client at `ready` and handles every created check/save card.
 * AI-controlled = a combatant of the live combat flagged `agentControlled`.
 */
export function registerMythicGainHooks(hooks, { g = globalThis, recordEvent = null } = {}) {
  let table = [];
  hooks.once("ready", async () => {
    if (!g.game?.user?.isGM) return;
    try {
      const res = await g.fetch(`modules/${GAIN_MODULE_ID}/data/mythic-point-gains.json`);
      table = loadGainTable(await res.json());
    } catch (err) {
      console.warn(`${GAIN_MODULE_ID} | #1117: the mythic point gain table could not be loaded; gains are off:`, err?.message ?? err);
    }
  });
  hooks.on("createChatMessage", (message) => {
    if (!table.length) return undefined;
    const combatantOf = (actor) => Array.from(g.game?.combat?.combatants ?? []).find((c) => c.actor?.id === actor.id) ?? null;
    return handleOutcomeMessage(message, {
      table,
      // #1117: the gain goes into the AI history; a failing write never undoes it.
      onGain: async ({ actor, slug, amount, before, after }) => {
        if (!recordEvent) return;
        try {
          const feat = (actor.itemTypes?.feat ?? []).find((i) => i?.slug === slug);
          const name = feat?.name ?? slug.split("-").map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ");
          await recordEvent(g.game?.combat, combatantOf(actor), {
            kind: "gain",
            summary: name,
            text: `gained ${amount} Mythic Point${amount === 1 ? "" : "s"}`,
            spent: -amount,
            before,
            after,
          });
        } catch (err) {
          console.error(`${GAIN_MODULE_ID} | #1117: recording the Mythic Point gain failed:`, err?.message ?? err);
        }
      },
      actorOf: (m) => m.actor ?? g.game?.actors?.get?.(m.speaker?.actor) ?? null,
      isAiActor: (actor) =>
        Array.from(g.game?.combat?.combatants ?? []).some((c) => c.actor?.id === actor.id && c.getFlag?.(GAIN_MODULE_ID, "agentControlled") === true),
      isActiveGm: () => g.game?.users?.activeGM?.isSelf ?? g.game?.user?.isGM ?? false,
      now: () => g.game?.time?.worldTime ?? null,
    });
  });
}

// --- Daily refill -------------------------------------------------------------

const hasCallingItem = (actor) =>
  [...(actor?.itemTypes?.feat ?? []), ...(actor?.items?.contents ?? actor?.items ?? [])].some((i) => i?.system?.category === "calling");

/**
 * The value a mythic character starts a day (the module's "session") with.
 * pf2e 8.5.0 stores no per-calling start value (the calling feats carry only a
 * GrantItem of Rewrite Fate -- checked against the classfeatures pack); the
 * Mythic rules summary in the system's own GM Screen journal says "Gain 3 at
 * the start of a session, and can have 3 maximum", i.e. the pool maximum. So
 * the source is always "max"; `hasCalling` lets the caller note a mythic actor
 * with no Calling item. Null for a non-mythic actor.
 */
export function callingStartValue(actor) {
  const pts = mythicPoints(actor);
  if (!pts) return null;
  return { value: pts.max, source: "max", hasCalling: hasCallingItem(actor) };
}

/** Drops the in-memory gain reservations of one actor (the rest flow re-opens the day's windows). */
export function clearGainWindows(actorId) {
  for (const key of [...reservedWindows]) if (key.startsWith(`${actorId}:`)) reservedWindows.delete(key);
}

/**
 * After a successful Rest for the Night: restores every MYTHIC actor in
 * `actors` to its start value (never lowering a larger pool) and clears its
 * per-day gain windows; non-mythic actors and NPCs are untouched. Never
 * throws -- a failed write is reported in `notes` and the others still refill.
 * Returns `{ refilled: [{ id, before, after, source }], notes: [string] }`.
 */
export async function refillMythicPoints(actors) {
  const refilled = [];
  const notes = [];
  for (const actor of actors ?? []) {
    const start = callingStartValue(actor);
    if (!start) continue;
    try {
      const before = mythicPoints(actor).value;
      if (before < start.value) {
        await actor.update({ [PATH]: start.value });
        refilled.push({ id: actor.id, before, after: start.value, source: start.source });
      }
      if (!start.hasCalling) {
        notes.push(`${actor.name ?? actor.id} has no Calling item; Mythic Points were restored to the pool maximum (${start.value}).`);
      }
      if (actor.getFlag?.("pf2e-dungeon-crawl", MYTHIC_GAIN_FLAG)) await actor.unsetFlag("pf2e-dungeon-crawl", MYTHIC_GAIN_FLAG);
      clearGainWindows(actor.id);
    } catch (err) {
      console.error(`pf2e-dungeon-crawl | #1117: refilling ${actor?.name ?? actor?.id}'s Mythic Points failed:`, err?.message ?? err);
      notes.push(`${actor?.name ?? actor?.id}: the Mythic Point refill failed (${err?.message ?? err}); set it by hand.`);
    }
  }
  return { refilled, notes };
}
