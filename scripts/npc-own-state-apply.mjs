/**
 * #1686: executing a reviewed own-state ability (the table of npc-own-state.mjs): Dueling Dance, Aldori Parry,
 * Twin Parry, Chug and No Retreat. The offer has already read the requirements; they are re-evaluated here, live,
 * before anything is spent. Every Foundry-touching step is injected (`deps`), so the file imports only the pure
 * predicates. Overtake Soul (`killSave`) is not applied here.
 */
import { anyWeaponHasTrait } from "./npc-own-state.mjs";

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";

/** The effect link Twin Parry applies: the parry-trait effect when either held weapon has the `parry` trait. */
export function twinParryUuid(effect, heldItems) {
  return anyWeaponHasTrait(heldItems, "parry") ? effect.parryUuid : effect.plainUuid;
}

/** The kinds this executor applies (killSave is Task 5). */
export const isApplicableOwnState = (entry) => !!entry && entry.effect?.kind !== "killSave";

/**
 * Applies `entry`. `ctx`: { combatant, item, entry }. `deps`:
 *  requirementsHold(requirements) -> boolean (live); heldItems() -> item[];
 *  parryEffectIds() -> string[] (the actor's parry-flagged effects); deleteEffects(ids);
 *  createEffect(uuid, flags) -> boolean; createAcEffect({ bonus, type }, flags) -> boolean;
 *  heal(formula) -> { performed, healed }; raiseCondition(slug, value) -> { applied };
 *  recordExpiry(slug, seconds).
 * Returns `{ performed, text, tone, healed? }`; `performed: false` means nothing was spent.
 */
export async function applyOwnState(ctx, deps) {
  const { combatant, item, entry } = ctx;
  if (!isApplicableOwnState(entry)) return { performed: false };
  if (!deps.requirementsHold(entry.requirements)) return { performed: false };
  const effect = entry.effect;
  const flags = entry.parryTracked ? { parry: { entryKey: entry.key, itemId: item.id } } : null;

  if (effect.kind === "heal") {
    const result = await deps.heal(effect.formula);
    if (!result?.performed) return { performed: false };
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

/** One line for the picker. */
export function describeOwnState(entry, item = null) {
  const e = entry.effect;
  const what =
    e.kind === "heal" ? `regains ${e.formula} HP`
    : e.kind === "acEffect" ? `+${e.bonus} ${e.type} bonus to AC until the start of its next turn`
    : e.kind === "twinParry" ? "+1 circumstance bonus to AC (+2 with a parry-trait weapon) until the start of its next turn"
    : e.condition ? `gains its effect for ${e.condition.minutes} minute and becomes ${e.condition.slug} ${e.condition.value}`
    : "gains its effect";
  return `${item?.name ?? entry.name}: ${what}`;
}
