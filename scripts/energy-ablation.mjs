/**
 * #4038: Energy Ablation (wizard 2 spellshape, pf2e 8.7.2): "If your next action is to Cast a Spell that deals at least one type of energy damage
 * (acid, cold, electricity, fire, force, sonic, vitality, or void), you gain resistance to an energy damage type of your choice equal to the spell's
 * rank. The resistance lasts until the end of your next turn." The AI path is the `selfResistance` spellshape kind (spellshape-pending.mjs, pinned by
 * spellshape-state.mjs ENERGY_ABLATION_PIN_HASH): this file holds what the opponents are known to deal (the type pick's input) and the cast-time grant,
 * which copies the system's own `Effect: Energy Ablation` with both ChoiceSet picks set (feat-effect-choices.mjs applyChoice) and builds no resistance by hand.
 *
 * #4095: the AI path includes fire because the TEXT lists it; the pack's own ItemAlteration (the player's spell-card link) omits fire. A player's
 * fire cast gets no card link from the system: a named limit, not fixed here.
 */
import { ENERGY_ABLATION_TYPES, ENERGY_ABLATION_EFFECT_UUID, spellshapeCastFailed } from "./spellshape-pending.mjs";
import { applyChoice } from "./feat-effect-choices.mjs";
import { withModuleEndsWithCombat } from "./combat-scoped-effect.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const asArray = (v) => (Array.isArray(v) ? v : []);
const energy = (t) => (typeof t === "string" && ENERGY_ABLATION_TYPES.includes(t) ? t : null);

/** The damage types of one Strike: an NPC melee/ranged item's `system.damageRolls` entries (`damageType`), or a weapon's `system.damage.damageType`. */
function strikeTypes(action) {
  const item = action?.item ?? action?.weapon;
  const rolls = Object.values(item?.system?.damageRolls ?? {}).map((r) => r?.damageType);
  const weapon = item?.system?.damage?.damageType;
  return [...rolls, ...(typeof weapon === "string" ? [weapon] : [])];
}

/** The damage types of one spell: its `system.damage` entries (an object keyed by id, each with a `type` string). */
const spellTypes = (spell) => Object.values(spell?.system?.damage ?? {}).map((d) => d?.type);

/**
 * `{ [energyType]: count }` over the actors' Strikes and spells: each Strike and each spell counts once per energy type it can deal (physical and other
 * types are ignored). An unreadable actor contributes nothing. Never throws.
 */
export function opponentEnergyTally(actors) {
  const tally = {};
  for (const actor of asArray(actors)) {
    try {
      const seen = [];
      for (const action of asArray(actor?.system?.actions)) seen.push([...new Set(strikeTypes(action).map(energy).filter(Boolean))]);
      for (const entry of asArray(actor?.spellcasting?.contents)) {
        for (const spell of asArray(entry?.spells?.contents)) seen.push([...new Set(spellTypes(spell).map(energy).filter(Boolean))]);
      }
      for (const types of seen) for (const t of types) tally[t] = (tally[t] ?? 0) + 1;
    } catch {
      /* unreadable: contributes nothing */
    }
  }
  return tally;
}

/**
 * Copies the pack effect onto `actor` with the type and rank picks set (`flags.pf2e.rulesSelections.energyAblationType` / `energyAblationRank`; the rank
 * is the ChoiceSet's string key). Returns the created item, or null when the effect cannot be found, a pick is not a legal option (a type outside the
 * eight, a rank outside 1..10) or the actor refuses it. Never throws. `deps`: `{ fromUuid, localize }`.
 */
export async function createAblationEffect(actor, { type, rank } = {}, deps = {}) {
  try {
    const fromUuid = deps.fromUuid ?? globalThis.fromUuid;
    const localize = deps.localize ?? ((k) => globalThis.game?.i18n?.localize?.(k) ?? k);
    if (!actor || !energy(type) || !Number.isInteger(rank)) return null;
    const effect = await fromUuid?.(ENERGY_ABLATION_EFFECT_UUID);
    if (typeof effect?.toObject !== "function") return null;
    const source = effect.toObject();
    const rules = source.system?.rules ?? [];
    const typeIndex = rules.findIndex((r) => r?.key === "ChoiceSet" && r.flag === "energyAblationType");
    const rankIndex = rules.findIndex((r) => r?.key === "ChoiceSet" && r.flag === "energyAblationRank");
    if (typeIndex < 0 || rankIndex < 0) return null;
    const picked = applyChoice(source, actor, { picks: [{ ruleIndex: typeIndex, value: type }, { ruleIndex: rankIndex, value: String(rank) }].sort((a, b) => a.ruleIndex - b.ruleIndex) }, localize);
    if (!picked) return null;
    const data = withModuleEndsWithCombat({ ...picked, flags: { ...picked.flags, [MODULE_ID]: { ...picked.flags?.[MODULE_ID], energyAblation: true } } });
    const made = await actor.createEmbeddedDocuments("Item", [data]);
    return Array.isArray(made) && made.length ? made[0] : null;
  } catch (err) {
    console.error(`${MODULE_ID} | #4038: creating Effect: Energy Ablation failed:`, err?.message ?? err);
    return null;
  }
}

/**
 * The cast-time grant: after a cast that carries the selfResistance spellshape and RESOLVED, the effect is created on the caster with the candidate's
 * type and rank. A cast that failed to start (`spellshapeCastFailed`: no result, the record is kept and the action not spent), an unperformed or skipped
 * result, and any candidate without the record create nothing. Returns the created item or null. Never throws.
 */
export async function applyEnergyAblationAfterCast({ candidate, executionResult, actor } = {}, deps = {}) {
  try {
    const pick = candidate?.spellshape?.modification?.kind === "selfResistance" ? candidate.spellshape.selfResistance : null;
    if (!pick || spellshapeCastFailed(candidate, executionResult)) return null;
    if (executionResult && (executionResult.performed === false || executionResult.skipped)) return null;
    return await createAblationEffect(actor, pick, deps);
  } catch (err) {
    console.error(`${MODULE_ID} | #4038: the Energy Ablation grant failed:`, err?.message ?? err);
    return null;
  }
}
