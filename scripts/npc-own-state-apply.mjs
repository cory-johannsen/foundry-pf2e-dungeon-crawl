/**
 * #1686: executing a reviewed own-state ability (the table of npc-own-state.mjs): Dueling Dance, Aldori Parry,
 * Twin Parry, Chug and No Retreat. The offer has already read the requirements; they are re-evaluated here, live,
 * before anything is spent. Every Foundry-touching step is injected (`deps`), so the file imports only the pure
 * predicates. Overtake Soul (`killSave`) is a save-or-die against the creature the user has Grabbed.
 */
import { anyWeaponHasTrait } from "./npc-own-state.mjs";
import { NON_FLESH_TRAITS } from "./corpses.mjs";

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";

/** The effect link Twin Parry applies: the parry-trait effect when either held weapon has the `parry` trait. */
export function twinParryUuid(effect, heldItems) {
  return anyWeaponHasTrait(heldItems, "parry") ? effect.parryUuid : effect.plainUuid;
}

/** Every reviewed kind is applied here. */
export const isApplicableOwnState = (entry) => !!entry;

/** A living creature: none of the corpse code's non-flesh traits (construct, undead, elemental, incorporeal, spirit). */
export function isLivingTarget(actor) {
  const traits = Array.from(actor?.system?.traits?.value ?? actor?.traits ?? []);
  return !traits.some((t) => NON_FLESH_TRAITS.has(t));
}

const SAVE_FAILED = new Set(["failure", "criticalFailure"]);

/**
 * Applies `entry`. `ctx`: { combatant, item, entry }. `deps`:
 *  requirementsHold(requirements) -> boolean (live); heldItems() -> item[];
 *  parryEffectIds() -> string[] (the actor's parry-flagged effects); deleteEffects(ids);
 *  createEffect(uuid, flags) -> boolean; createAcEffect({ bonus, type }, flags) -> boolean;
 *  heal(formula) -> { performed, healed }; raiseCondition(slug, value) -> { applied };
 *  recordExpiry(slug, seconds); healBlocked(entry) -> boolean, recordLockout(entry, seconds) and
 *  spendCounter(spec) (#1935, heal entries); for `killSave`: grabbedLivingTarget() -> combatant|null (live),
 *  rollSave(target, { save, dc, traits }) -> outcome|null, kill(target), tempHp(amount) (never lowers a larger value).
 * Returns `{ performed, text, tone, healed? }`; `performed: false` means nothing was spent.
 */
export async function applyOwnState(ctx, deps) {
  const { combatant, item, entry } = ctx;
  if (!isApplicableOwnState(entry)) return { performed: false };
  if (!deps.requirementsHold(entry.requirements)) return { performed: false };
  // #1935: a lockout or an empty counter, re-read live like the requirements.
  if (entry.effect.kind === "heal" && (await deps.healBlocked?.(entry))) return { performed: false };
  const effect = entry.effect;
  if (effect.kind === "killSave") return applyKillSave(ctx, deps);
  const flags = entry.parryTracked ? { parry: { entryKey: entry.key, itemId: item.id } } : null;

  if (effect.kind === "heal") {
    const result = await deps.heal(effect.formula);
    if (!result?.performed) return { performed: false };
    // #1935: the heal was performed (even at full HP), so the lockout starts and a counter use is spent; a failed
    // write is the dependency's to log and never blocks the heal.
    try {
      if (effect.lockoutSeconds) await deps.recordLockout?.(entry, effect.lockoutSeconds);
      if (effect.spendsCounter) await deps.spendCounter?.(effect.spendsCounter);
    } catch (err) {
      console.error(`pf2e-dungeon-crawl | #1935: recording ${entry.name}'s use failed:`, err?.message ?? err);
    }
    return { performed: true, healed: result.healed ?? 0, text: `regains ${result.healed ?? 0} HP`, tone: "success" };
  }

  // A repeat parry replaces the previous one: the old effects go only after the new one exists.
  const previous = entry.parryTracked ? await deps.parryEffectIds() : [];
  let ok;
  let label;
  if (effect.kind === "acEffect") {
    ok = await deps.createAcEffect({ bonus: effect.bonus, type: effect.type }, flags);
    label = `+${effect.bonus} ${effect.type} AC`;
  } else {
    const uuid = effect.kind === "twinParry" ? twinParryUuid(effect, deps.heldItems()) : effect.uuid;
    ok = await deps.createEffect(uuid, flags);
    label = effect.kind === "twinParry" ? (uuid === effect.parryUuid ? "+2 circumstance AC (parry trait)" : "+1 circumstance AC") : "its effect";
  }
  if (!ok) return { performed: false };
  if (previous.length) await deps.deleteEffects(previous);

  const notes = [];
  if (effect.condition) {
    const { applied } = await deps.raiseCondition(effect.condition.slug, effect.condition.value);
    if (applied) await deps.recordExpiry(effect.condition.slug, effect.condition.minutes * 60);
    notes.push(`${effect.condition.slug} ${effect.condition.value}`);
  }
  return { performed: true, text: `${nameOf(combatant)} gains ${label}${notes.length ? ` and becomes ${notes.join(", ")}` : ""}`, tone: "success" };
}

/**
 * Overtake Soul: the Grabbed living creature makes the Fortitude save (its incapacitation trait is passed with the
 * ability's own traits, so pf2e shifts the degree against the user's level); on a failure or critical failure it
 * dies and the user gains the temporary HP (the larger of that and what it has; the linked Effect is only that
 * same TempHP rule, so it is never created as well). A success changes nothing, the action is still spent.
 * No live target, or no save result, spends nothing.
 */
async function applyKillSave(ctx, deps) {
  const { combatant, item, entry } = ctx;
  const effect = entry.effect;
  const target = await deps.grabbedLivingTarget();
  if (!target) return { performed: false };
  const traits = [...new Set([...(effect.traits ?? []), ...(item?.system?.traits?.value ?? [])])];
  const outcome = await deps.rollSave(target, { save: effect.save, dc: effect.dc, traits, rollOptions: [] });
  if (!outcome) return { performed: false };
  if (!SAVE_FAILED.has(outcome)) return { performed: true, text: `${nameOf(target)} resists ${item?.name ?? entry.name}`, tone: "info" };
  await deps.kill(target);
  await deps.tempHp(effect.tempHp);
  return { performed: true, text: `${nameOf(target)} dies; ${nameOf(combatant)} gains ${effect.tempHp} temporary HP`, tone: "success" };
}

/** One line for the picker. */
export function describeOwnState(entry, item = null) {
  const e = entry.effect;
  const what =
    e.kind === "heal" ? `regains ${e.formula} HP`
    : e.kind === "acEffect" ? `+${e.bonus} ${e.type} bonus to AC until the start of its next turn`
    : e.kind === "killSave" ? `a grabbed living creature makes a ${e.save} DC ${e.dc} save or dies; gains ${e.tempHp} temporary HP`
    : e.kind === "twinParry" ? "+1 circumstance bonus to AC (+2 with a parry-trait weapon) until the start of its next turn"
    : e.condition ? `gains its effect for ${e.condition.minutes} minute and becomes ${e.condition.slug} ${e.condition.value}`
    : "gains its effect";
  return `${item?.name ?? entry.name}: ${what}`;
}

/* ------------------------------------------------------------------------------------------------
 * Parry lifecycle (#1686 Task 4): a parry-flagged effect ends (or Twin Parry's swaps) when the weapons change.
 * ---------------------------------------------------------------------------------------------- */

const PARRY_FLAG_MODULE = "pf2e-dungeon-crawl";
const flagOf = (effect) => effect?.flags?.[PARRY_FLAG_MODULE]?.parry ?? null;
const sourceOf = (effect) => effect?.sourceId ?? effect?._stats?.compendiumSource ?? effect?.flags?.core?.sourceId ?? null;

/**
 * Re-evaluates the actor's parry-flagged effects against the CURRENT held items. `deps` (all injected):
 *  table() -> entries; parryEffects() -> effect items carrying flags.pf2e-dungeon-crawl.parry;
 *  heldItems() -> item[] (the offer's own reader); requirementsHold(requirements) -> boolean (the offer's own
 *  evaluator); deleteEffects(ids); createEffect(uuid, flags) -> boolean; announce(text); itemName(itemId) -> string.
 * Returns "removed" | "downgraded" | "upgraded" | "kept" (the strongest outcome over the actor's parry effects).
 * Never throws; an actor with no parry effect costs one effects query and nothing else.
 */
export async function recheckParry(actor, deps) {
  let outcome = "kept";
  try {
    const effects = Array.from((await deps.parryEffects()) ?? []).filter((e) => flagOf(e));
    if (!effects.length) return "kept";
    const table = (await deps.table()) ?? [];
    const toRemove = [];
    let removedName = null;
    for (const eff of effects) {
      const { entryKey, itemId } = flagOf(eff);
      const entry = table.find((e) => e.key === entryKey);
      if (!entry?.parryTracked) continue;
      if (!(await deps.requirementsHold(entry.requirements))) {
        toRemove.push(eff.id);
        removedName ??= (await deps.itemName?.(itemId)) || entry.name;
        continue;
      }
      if (entry.effect?.kind !== "twinParry") continue; // only Twin Parry carries a parry-trait clause
      const want = twinParryUuid(entry.effect, await deps.heldItems());
      const have = sourceOf(eff);
      if (!have || have === want || (have !== entry.effect.plainUuid && have !== entry.effect.parryUuid)) continue;
      // Create the replacement first; the old effect goes only once the new one exists.
      if (!(await deps.createEffect(want, { parry: { entryKey, itemId } }))) continue;
      await deps.deleteEffects([eff.id]);
      if (outcome === "kept") outcome = want === entry.effect.parryUuid ? "upgraded" : "downgraded";
    }
    if (toRemove.length) {
      await deps.deleteEffects(toRemove);
      outcome = "removed";
      await deps.announce(`${removedName} ends: ${actor?.name ?? "the creature"} no longer meets its requirements`);
    }
  } catch (err) {
    console.error(`${PARRY_FLAG_MODULE} | #1686: re-checking a parry effect failed:`, err?.message ?? err);
  }
  return outcome;
}

/** An item update whose changes touch `system.equipped` (nested or as a flattened key). */
export function parryRelevantUpdate(changes) {
  if (!changes || typeof changes !== "object") return false;
  if (changes.system?.equipped !== undefined) return true;
  return Object.keys(changes).some((k) => k === "system.equipped" || k.startsWith("system.equipped."));
}

/** Only weapons and shields change what a creature holds. */
const PARRY_ITEM_TYPES = new Set(["weapon", "shield"]);

const inFlight = new Map(); // actor id -> { again: boolean }

/**
 * The `updateItem` / `deleteItem` handler body. `change`: `{ changes }` for an update (acts only when it touches
 * `system.equipped`) or `{ deleted: true }`. `deps`: isGm() -> boolean (the active GM client), recheck(actor).
 * Overlapping rechecks of one actor are serialized: a call during a running one only flags a single rerun, so the
 * effect create/delete hooks a swap fires (effects are not weapons and are ignored) can never loop.
 */
export async function handleParryItemChange(item, change, deps) {
  try {
    if (!deps.isGm()) return null;
    if (!PARRY_ITEM_TYPES.has(item?.type)) return null;
    if (!change?.deleted && !parryRelevantUpdate(change?.changes)) return null;
    const actor = item.parent;
    if (!actor || actor.documentName !== "Actor") return null;
    const key = actor.id ?? actor.uuid ?? actor;
    const running = inFlight.get(key);
    if (running) {
      running.again = true;
      return null;
    }
    const state = { again: false };
    inFlight.set(key, state);
    let result = null;
    try {
      do {
        state.again = false;
        result = await deps.recheck(actor);
      } while (state.again);
    } finally {
      inFlight.delete(key);
    }
    return result;
  } catch (err) {
    console.error(`${PARRY_FLAG_MODULE} | #1686: parry hook failed:`, err?.message ?? err);
    return null;
  }
}
