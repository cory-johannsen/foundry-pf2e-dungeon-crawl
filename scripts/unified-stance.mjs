/**
 * #4015: Unified Stance (Beast Lord, level 16; pf2e 8.7.2): "Requirements: You and your united companion are within 15 feet of each other. ... When you enter this
 * stance, your united companion gains the Quickened condition and, when Commanded, can use the extra action to Stride or Strike."
 * Entering is checked by stance-guard.mjs against the reviewed row (the `unitedCompanionWithin` predicate, #3124); this leaf adds the companion's side: a module effect
 * on the companion's actor, carrying the `restrictedQuickened` flag (Stride or Strike only, every turn while it exists) that combat-leaves' `seedRestrictedExtraActions`
 * (#1772, merged with other restricted sources by #2960) reads, and removes it when the stance's effect is deleted.
 *
 * READINGS (named): "when Commanded" has no Command action in the module, so the extra action is simply available on the companion's own turn for a Stride or Strike.
 * The extra action is spent only where the companion has a combatant (the turn loop seeds from `combat.combatants`); a companion without one shows the effect on its
 * token and nothing spends it module-side. Ending a stance whose requirement later fails is #3129's watch (gear, conditions, traits), not movement.
 * Leaf: never imports dungeon-combat.mjs. Every function here never throws.
 */
import { conditionItemUuid } from "./condition-uuid.mjs";
import { isStanceEffect, stanceEntryOf } from "./stance-guard.mjs";
import { evaluateStanceRequirement, getStanceRequirementTable } from "./stance-requirements.mjs";
import { tokenDocOf } from "./mountain-stance.mjs";
import { unitedCompanionOf } from "./united-companions.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const UNIFIED_STANCE_FLAG = "unifiedStanceCompanion";
export const UNIFIED_STANCE_SLUG = "unified-stance";
const RESTRICT_TO = Object.freeze(["stride", "strike"]);

const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};

/** The companion's effect: Quickened, Stride or Strike only, for as long as the stance lasts (no duration of its own; no combat-end cleanup tag). */
export function unifiedStanceEffectSource({ stanceItemId, lordName, lordActorId }) {
  return {
    name: "Quickened (Unified Stance)",
    type: "effect",
    img: "icons/svg/clockwork.svg",
    system: {
      description: { value: `<p>${lordName ?? "Your united companion"}'s Unified Stance: you are Quickened while it lasts, but can use the extra action only to Stride or Strike.</p>` },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      rules: [{ key: "GrantItem", uuid: conditionItemUuid("quickened"), inMemoryOnly: true }],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { restrictedQuickened: { restrictTo: [...RESTRICT_TO], recurring: true }, [UNIFIED_STANCE_FLAG]: { stanceItemId, lordActorId: lordActorId ?? null } } },
  };
}

const hasOurEffect = (actor, stanceItemId) => listOf(actor?.itemTypes?.effect).some((e) => e?.flags?.[MODULE_ID]?.[UNIFIED_STANCE_FLAG]?.stanceItemId === stanceItemId);

/**
 * The stance's effect was created: when it is Unified Stance, its requirement holds and the companion is read (ok true), gives the companion's actor the
 * effect. A second call for the same stance adds nothing. `deps`: originOf, table, scenes (tests). Resolves undefined.
 */
export async function onUnifiedStanceEntered(effect, deps = {}) {
  try {
    const actor = effect?.parent;
    if (!actor || !isStanceEffect(effect, deps.originOf)) return;
    const stands = () => listOf(actor.itemTypes?.effect).some((e) => e?.id === effect.id);
    if (!stands()) return; // already gone
    const { entry } = stanceEntryOf(actor, effect, deps.originOf, deps.table ?? getStanceRequirementTable());
    if (entry?.featSlug !== UNIFIED_STANCE_SLUG) return;
    const own = tokenDocOf(actor);
    // The guard (stance-guard.mjs, same createItem) decides refusal on the same row; this hook does not wait for it: it makes the companion effect only when the row's
    // requirement is met right now, and takes it back if the stance is gone by the time it is made (a refused or duplicate stance is deleted by the guard).
    if (evaluateStanceRequirement(entry, actor, own).ok !== true) return;
    const found = unitedCompanionOf(actor, own?.parent ?? null, { ownToken: own, scenes: deps.scenes ?? globalThis.game?.scenes });
    if (found.ok !== true) return;
    const companion = found.token?.actor;
    if (!companion || hasOurEffect(companion, effect.id)) return;
    const made = await companion.createEmbeddedDocuments("Item", [unifiedStanceEffectSource({ stanceItemId: effect.id, lordName: actor.name, lordActorId: actor.id })]);
    if (!stands()) {
      const ids = Array.from(made ?? []).map((d) => d?.id).filter(Boolean);
      if (ids.length) await companion.deleteEmbeddedDocuments("Item", ids);
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #4015: Unified Stance could not give its companion the effect (${err?.message ?? err}); add Quickened (Stride or Strike only) by hand.`);
  }
}

/**
 * A stance effect was deleted: removes the companion effects keyed to THIS stance's item id (searched on every scene's tokens, so a companion that has moved
 * scenes is found too). Not Unified Stance (no companion effect carries that id) does nothing. Resolves undefined.
 */
export async function onUnifiedStanceEnded(effect, deps = {}) {
  try {
    if (!effect?.id || effect.type !== "effect") return;
    for (const scene of listOf(deps.scenes ?? globalThis.game?.scenes)) {
      for (const token of listOf(scene?.tokens)) {
        const actor = token?.actor;
        if (!actor || !hasOurEffect(actor, effect.id)) continue;
        const ids = listOf(actor.itemTypes?.effect).filter((e) => e?.flags?.[MODULE_ID]?.[UNIFIED_STANCE_FLAG]?.stanceItemId === effect.id).map((e) => e.id);
        if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
      }
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #4015: removing Unified Stance's companion effect failed (${err?.message ?? err}); remove it by hand.`);
  }
}
