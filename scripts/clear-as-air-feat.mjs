/**
 * #2167: Clear as Air on an agent-controlled kineticist -- the vocabulary entry, the executor, the extension Sustain (#2490) calls,
 * and what a hostile action does to the effect. The rules are in clear-as-air.mjs (pure); this is the Foundry layer. The effect is
 * module-built (the system has none) with the condition granted in memory, so the module deletes it itself. Never imports dungeon-combat.mjs.
 */
import { parseTargetedFeat } from "./feat-action-shapes.mjs";
import { findFeatItem, kineticImpulseRequirementsHold } from "./combat-primitives.mjs";
import { featGatingTraits, targetedActionUsable } from "./combat-leaves.mjs";
import { isHostileCheckContext } from "./antagonize.mjs";
import { MODULE_ROLLED_FLAG } from "./module-roll-marker.mjs";
import { isOverflowImpulseItem, overflowAvailable } from "./kinetic-overflow.mjs"; // #2915
import { impulseSustainEntryFor, recordImpulseUse } from "./impulse-sustain.mjs"; // #2490
import {
  CLEAR_AS_AIR_SLUG, CLEAR_AS_AIR_EFFECT_SLUG, CLEAR_AS_AIR_LAST_USE_FLAG,
  conditionForUse, onHostileAction, clearAsAirEffectSource, clearAsAirNote,
} from "./clear-as-air.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const NEXT_TURN_END = "turn-end";
const NEXT_TURN_START = "turn-start";

/** The actor's active Clear as Air effect item, or null. Reads the live `itemTypes.effect` array. */
export function activeClearAsAirEffect(actor) {
  return (actor?.itemTypes?.effect ?? []).find((e) => e?.slug === CLEAR_AS_AIR_EFFECT_SLUG) ?? null;
}

const initiativeOf = (combat, actor) => {
  const c = [...(combat?.combatants ?? [])].find((x) => x?.actor === actor || (x?.actor?.id && x.actor.id === actor?.id));
  return Number.isFinite(c?.initiative) ? c.initiative : null;
};

/** `{ descriptor }` when `item` is a reviewed, usable Clear as Air for `actor` now, else null. Never throws. */
function clearAsAirNow(actor, item, turnState, { assumeAura = false } = {}) {
  try {
    if (item?.slug !== CLEAR_AS_AIR_SLUG) return null;
    const descriptor = parseTargetedFeat(item);
    if (descriptor?.shape !== "conditionSelf" || !targetedActionUsable(actor, item, descriptor, turnState)) return null;
    if (!kineticImpulseRequirementsHold(actor, descriptor, { assumeAura }) || activeClearAsAirEffect(actor)) return null;
    // #2915: one overflow impulse per round, even after the aura is revitalized.
    if (isOverflowImpulseItem(item) && !overflowAvailable(actor, globalThis.game?.combat?.round ?? actor?.combat?.round)) return null;
    return { descriptor };
  } catch {
    return null;
  }
}

/** The Clear as Air vocabulary entry (0 or 1) for `actor`: a character kineticist with the reviewed feat. */
export function computeClearAsAirEntries(actor, turnState, { assumeAura = false } = {}) {
  if (actor?.type !== "character") return [];
  const entries = [];
  for (const item of [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])]) {
    const now = clearAsAirNow(actor, item, turnState, { assumeAura });
    if (!now) continue;
    entries.push({
      itemId: item.id, slug: item.slug, name: item.name, cost: now.descriptor.cost, traits: featGatingTraits(item),
      effectSummary: "become Invisible until the end of your next turn (Concealed on a reuse within 10 minutes); a hostile action ends or weakens it by level",
    });
  }
  return entries;
}

/** Creates the effect first (a failure spends no action), then records the use. `{ performed, attacks: 0, text, tone }`. */
export async function executeClearAsAirFeat(combat, combatant, candidate) {
  const actor = combatant?.actor;
  const item = findFeatItem(actor, candidate?.itemId);
  if (!item || !clearAsAirNow(actor, item, { actionsRemaining: Infinity })) return { performed: false };
  const now = globalThis.game?.time?.worldTime ?? 0;
  const condition = conditionForUse({ lastUse: actor.getFlag?.(MODULE_ID, CLEAR_AS_AIR_LAST_USE_FLAG), now });
  const initiative = Number.isFinite(combatant.initiative) ? combatant.initiative : null;
  const source = clearAsAirEffectSource({ condition, expiry: NEXT_TURN_END, level: actor.level, now, name: item.name });
  if (initiative !== null) source.system.start = { value: now, initiative };
  let created;
  try {
    created = await actor.createEmbeddedDocuments("Item", [source]);
  } catch (err) {
    console.error(`${MODULE_ID} | #2167: applying Clear as Air failed:`, err?.message ?? err);
    return { performed: false };
  }
  await recordImpulseUse(actor, combat, combatant, item, impulseSustainEntryFor(item), created?.[0]); // #2490: the Sustain record
  try {
    await actor.setFlag(MODULE_ID, CLEAR_AS_AIR_LAST_USE_FLAG, now);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2167: could not record the Clear as Air use:`, err?.message ?? err);
  }
  const word = condition === "concealed" ? "Concealed (used again within 10 minutes)" : "Invisible";
  return { performed: true, attacks: 0, text: `${item.name}: ${word} until the end of your next turn. ${clearAsAirNote()}`, tone: "success" };
}

/** Sustain (#2490) calls this: the effect lasts until the end of the actor's next turn from now. False when nothing was extended. Never throws. */
export async function extendClearAsAir(actor, { combat } = {}) {
  try {
    const effect = activeClearAsAirEffect(actor);
    if (!effect) return false;
    const initiative = initiativeOf(combat, actor);
    const now = globalThis.game?.time?.worldTime ?? 0;
    await effect.update({
      "system.start": { value: now, initiative },
      "system.duration": { value: 1, unit: "rounds", expiry: NEXT_TURN_END, sustained: false },
    });
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #2167: could not extend Clear as Air:`, err?.message ?? err);
    return false;
  }
}

/** What a hostile action does to `actor`'s Clear as Air effect, by the actor's level. Idempotent. Never throws. */
export async function afterHostileActionForClearAsAir(actor, { combat } = {}) {
  try {
    const effect = activeClearAsAirEffect(actor);
    if (!effect) return;
    const flag = effect.flags?.[MODULE_ID]?.clearAsAir ?? {};
    const { action } = onHostileAction({ level: actor.level, current: flag.condition ?? "invisible" });
    if (action === "end") {
      await effect.delete();
    } else if (action === "replaceConcealed") {
      const now = globalThis.game?.time?.worldTime ?? 0;
      const source = clearAsAirEffectSource({ condition: "concealed", expiry: NEXT_TURN_START, level: actor.level, now, name: "Clear as Air" });
      const initiative = initiativeOf(combat, actor);
      if (initiative !== null) source.system.start = { value: now, initiative };
      await effect.delete();
      await actor.createEmbeddedDocuments("Item", [source]);
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #2167: Clear as Air hostile-action handling failed:`, err?.message ?? err);
  }
}

/** A damage roll that is only healing is not a hostile action (healing is not harm). Reads the roll's kinds Set when present. */
function isHealingOnly(message) {
  const kinds = message?.rolls?.[0]?.kinds;
  return kinds instanceof Set && kinds.has("healing") && !kinds.has("damage");
}

/** createChatMessage (active GM only): a hostile roll by an actor with the effect that the module did not roll itself (a hand roll). Never throws. */
export async function handleHostileActionForClearAsAir(message, deps = {}) {
  try {
    if (!deps.isActiveGM?.()) return;
    const context = message?.flags?.pf2e?.context;
    if (!isHostileCheckContext(context) || isHealingOnly(message)) return;
    // "The impulse ends after that action is COMPLETED": a roll the module made itself is one step of a candidate it is still executing (a Strike's
    // attack, then its damage, while the Invisible attacker keeps its off-guard rider); applyAgentDecision's post-action step ends it when the whole candidate is done.
    if (message?.flags?.[MODULE_ID]?.[MODULE_ROLLED_FLAG] === true) return;
    const actor = deps.actorOf?.(message);
    if (!actor) return;
    await afterHostileActionForClearAsAir(actor, { combat: deps.activeCombat?.() ?? null });
  } catch (err) {
    console.warn(`${MODULE_ID} | #2167: Clear as Air message handling failed:`, err?.message ?? err);
  }
}

/** Registers the one createChatMessage handler (called from Hooks.once("ready") via module.mjs's safeRegister). */
export function registerClearAsAirHooks(Hooks, deps) {
  Hooks.on("createChatMessage", (message) => handleHostileActionForClearAsAir(message, deps));
}
