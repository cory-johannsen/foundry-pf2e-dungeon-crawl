/**
 * #2166: the `turnStart` own-event trigger for free feats whose Trigger is "Your turn begins" (Imperious Aura,
 * Effortless Impulse). `emitTurnStart(combat)` runs once when a combatant's turn begins, before the AI plans the
 * turn, and hands the combatant's own-event options for `turnStart` to `emitOwnEvent` (npc-own-event.mjs), so the
 * reviewed trigger table, the free-action rules, the decision path and #2143's offered-options log all apply.
 *
 * This file holds the firing guard, the option builders npc-own-event.mjs's collector calls and the executors;
 * everything that needs the combat engine (the GM check, the module-combat test, the own-event deps, the stance
 * vocabulary, the self-effect runner, Sustain's deps) is injected. dungeon-combat.mjs registers it once through
 * `registerTurnStartFeatDeps`, so the combat core gains no logic and this file imports nothing from it.
 */
import { getTriggerTable, matchTriggerEntry } from "./npc-trigger-abilities.mjs";
import { kineticState } from "./kinetic-state.mjs";
import { buildSustainCandidates } from "./sustained-effects.mjs";
import { ownEffectPresent } from "./impulse-sustain.mjs"; // #2490
import { executeUnleashPsyche } from "./unleash-psyche.mjs"; // #2845
import { flipCloak } from "./cloak-of-high-tide.mjs"; // #3729

const MODULE_ID = "pf2e-dungeon-crawl";

/** The combat flag holding the last `${round}:${turn}:${combatantId}` stamp the trigger fired for. */
export const TURN_START_FLAG = "turnStartFired";

let depsFactory = null;

/** Registers (or, with null, clears) the factory returning the injected deps; see `emitTurnStart`. */
export function registerTurnStartFeatDeps(factory) {
  depsFactory = typeof factory === "function" ? factory : null;
}

/** Whether a deps factory is registered (a wiring pin: the combat core registers it when it loads). */
export function turnStartDepsRegistered() {
  return depsFactory !== null;
}

/** The deps `emitTurnStart` uses when none are passed: the registered factory's result, or null. */
export function currentTurnStartDeps() {
  return depsFactory ? depsFactory() : null;
}

/**
 * Fires `turnStart` once for the combatant whose turn it now is. Needs the active GM client, a module combat, an
 * agent-controlled current combatant (a player character never fires) and a stamp different from the one in the
 * combat flag. The flag is written BEFORE the emit, so a failing emit is not retried by a later `updateCombat` for
 * the same turn; a failing flag write skips the emit. Never throws.
 * deps: { isActiveGm(), isModuleCombat(combat), emitOwnEvent, ownEventDeps(), secondAct?(combat, combatant) }. After the emit, `secondAct`
 * (#2130: Taljjae's Second Act, free, "Taljjae's turn begins") runs under the same once-per-turn stamp.
 */
export async function emitTurnStart(combat, deps = currentTurnStartDeps()) {
  try {
    if (!deps || !combat || !deps.isActiveGm?.() || !deps.isModuleCombat?.(combat)) return;
    const combatant = combat.combatant;
    if (!combatant?.id) return;
    if (typeof combatant.getFlag !== "function" || combatant.getFlag(MODULE_ID, "agentControlled") !== true) return;
    const stamp = `${combat.round}:${combat.turn}:${combatant.id}`;
    if (combat.getFlag?.(MODULE_ID, TURN_START_FLAG) === stamp) return;
    try {
      await combat.setFlag(MODULE_ID, TURN_START_FLAG, stamp);
    } catch (err) {
      console.error(`${MODULE_ID} | #2166: recording the turn-start stamp failed; turnStart not emitted:`, err?.message ?? err);
      return;
    }
    await deps.emitOwnEvent(combat, combatant, "turnStart", await turnStartContext(combatant, deps), withTurnStartExecutors(deps.ownEventDeps(), deps));
  } catch (err) {
    console.error(`${MODULE_ID} | #2166: turnStart for ${combat?.combatant?.name ?? "a combatant"} failed:`, err?.message ?? err);
  }
  try {
    await deps?.secondAct?.(combat, combat?.combatant); // #2130: Taljjae's Second Act (its own gates; returns whether it ran)
  } catch (err) {
    console.error(`${MODULE_ID} | #2130: Second Act failed:`, err?.message ?? err);
  }
}

// --- options -------------------------------------------------------------------------------------------------------

/** A full turn's actions: the stance vocabulary is asked as if all three were left (a free action spends none). */
const FULL_TURN_ACTIONS = 3;

const NOT_PERFORMED = Object.freeze({ performed: false });
const live = (c) => Boolean(c?.actor) && !c.isDefeated;

/** The items of `type` the actor owns: `actor.items` is an EmbeddedCollection live (a Map of values), an Array in a fixture. */
function ownedItems(actor, type) {
  const raw = actor?.items;
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.contents) ? raw.contents : raw && typeof raw[Symbol.iterator] === "function" ? [...raw] : [];
  return list.filter((i) => i?.type === type);
}

/** A feat's slug: `item.slug` live (derived), `system.slug` where present, else the sluggified name (a compendium-shaped item). */
export function featSlug(item) {
  const given = item?.slug ?? item?.system?.slug;
  if (typeof given === "string" && given) return given;
  return String(item?.name ?? "").toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Whether `effects` already hold the effect of `stance` (made from that feat, or from its compendium effect). */
function stanceIsActive(stance, effects) {
  const selfUuid = stance.system?.selfEffect?.uuid ?? null;
  return effects.some((e) => {
    if (stance.uuid && e.system?.context?.origin?.item === stance.uuid) return true;
    const source = e._stats?.compendiumSource ?? e.flags?.core?.sourceId ?? e.sourceId ?? null;
    return Boolean(selfUuid) && source === selfUuid;
  });
}

/**
 * Imperious Aura's options for `reactor`: one per stance impulse feat the actor holds that the reviewed entry lists, that
 * has a selfEffect to run, that the normal self-effect gates allow (`ctx.runnableStanceIds`, computed by `turnStartContext`;
 * none given offers nothing) and that is not already the active stance, while the kinetic aura is up. `item` is the Imperious
 * Aura item; nothing is offered when its text no longer matches the pinned entry.
 */
export function imperiousAuraOptions({ reactor, def, item, trigger, ctx = {} }) {
  const runnable = Array.isArray(ctx.runnableStanceIds) ? ctx.runnableStanceIds : [];
  const entry = matchTriggerEntry(getTriggerTable(), item);
  if (!entry || entry.trigger !== trigger || !Array.isArray(entry.stances)) return [];
  const actor = reactor?.actor;
  if (!kineticState(actor).auraActive) return [];
  const effects = ownedItems(actor, "effect");
  const options = [];
  for (const stance of ownedItems(actor, "feat")) {
    const slug = featSlug(stance);
    if (!entry.stances.includes(slug) || !runnable.includes(stance.id) || !stance.system?.selfEffect?.uuid || stanceIsActive(stance, effects)) continue;
    options.push({ reactor, def, optionKey: slug, ctx: { ...ctx, trigger, item, entry, stanceItemId: stance.id, stanceSlug: slug, summary: `Use ${stance.name} (${item.name})` } });
  }
  return options;
}

/** The Sustain candidates of `actor` for a free Sustain: a record's targets count while they are still creatures of the combat that stand. */
function sustainCandidatesFor(combat, actor) {
  const standing = (id) => {
    const c = combat?.combatants?.get?.(id) ?? [...(combat?.combatants ?? [])].find((x) => x?.id === id);
    return Boolean(c) && !c.isDefeated;
  };
  return buildSustainCandidates(actor, { actionsRemaining: FULL_TURN_ACTIONS, isAffectedEnemy: (t) => standing(t?.id), combatId: combat?.id, hasOwnEffect: (entry) => ownEffectPresent(actor, entry) }); // #2490
}

/**
 * Effortless Impulse's options for `reactor`: one per Sustain candidate #1102's records give (a record under its round
 * cap with a standing target), keyed by the ability slug. Nothing is offered when the item's text no longer matches the
 * pinned entry.
 */
export function effortlessImpulseOptions({ combat, reactor, def, item, trigger, ctx = {} }) {
  const entry = matchTriggerEntry(getTriggerTable(), item);
  if (!entry || entry.trigger !== trigger) return [];
  return sustainCandidatesFor(combat, reactor?.actor).map((candidate) => ({
    reactor, def, optionKey: candidate.abilitySlug,
    ctx: { ...ctx, trigger, item, entry, abilitySlug: candidate.abilitySlug, summary: `${candidate.name} (${item.name})` },
  }));
}

/**
 * The event context `turnStart` carries: `{}` for a creature without Imperious Aura, else `runnableStanceIds`, the ids of
 * the stances normal play would allow it to enter now (`deps.selfEffectVocabulary`, computeSelfEffectVocabularyEntries,
 * which is async, so it is read here and not in the synchronous collector). A failing read gives `{}` (nothing offered).
 */
export async function turnStartContext(combatant, deps) {
  try {
    const actor = combatant?.actor;
    if (!ownedItems(actor, "feat").some((f) => featSlug(f) === "imperious-aura")) return {};
    const vocabulary = await deps.selfEffectVocabulary(actor, FULL_TURN_ACTIONS);
    return { runnableStanceIds: vocabulary.map((e) => e.itemId) };
  } catch (err) {
    console.error(`${MODULE_ID} | #2166: reading the stances ${combatant?.name ?? "a creature"} may enter failed:`, err?.message ?? err);
    return {};
  }
}

// --- executors -----------------------------------------------------------------------------------------------------

/**
 * Imperious Aura: enters the chosen stance as a free action. Everything is re-checked first (the pinned text, the aura,
 * the stance feat, and the same safety gates a stance gets in normal play: `deps.selfEffectVocabulary` is
 * computeSelfEffectVocabularyEntries, which also supplies the stance to replace), so a stale offer spends nothing.
 * The stance runs through `deps.runSelfEffectFeat` (executeSelfEffectFeat: effect created first, previous stance removed,
 * usage card). It spends no action; it does count as the turn's stance action (`deps.markStanceUsed`), since PF2e allows
 * no second stance action for a round.
 * args: { combat, reactor, ctx: { item, entry, stanceItemId } }.
 */
export async function executeTurnStartStance({ combat, reactor, ctx = {} }, deps) {
  if (!live(reactor)) return NOT_PERFORMED;
  const entry = matchTriggerEntry(getTriggerTable(), ctx.item);
  if (!entry || entry.key !== ctx.entry?.key || entry.trigger !== "turnStart" || !Array.isArray(entry.stances)) return NOT_PERFORMED;
  const actor = reactor.actor;
  if (!kineticState(actor).auraActive) return NOT_PERFORMED;
  const stance = ownedItems(actor, "feat").find((f) => f.id === ctx.stanceItemId);
  if (!stance || !entry.stances.includes(featSlug(stance)) || !stance.system?.selfEffect?.uuid) return NOT_PERFORMED;
  const runnable = (await deps.selfEffectVocabulary(actor, FULL_TURN_ACTIONS)).find((e) => e.itemId === stance.id);
  if (!runnable) return NOT_PERFORMED;
  const result = await deps.runSelfEffectFeat(reactor, { itemId: stance.id, replacesStance: runnable.replacesStance ?? null });
  if (!result?.performed) return NOT_PERFORMED;
  try {
    await deps.markStanceUsed(combat, reactor.id);
  } catch (err) {
    console.error(`${MODULE_ID} | #2166: noting ${stance.name} as the turn's stance action failed:`, err?.message ?? err);
  }
  return { performed: true, tone: "success", text: `uses ${stance.name} (${ctx.item.name})` };
}

/**
 * Effortless Impulse: Sustains the chosen record now, through the existing Sustain (`deps.executeSustain(combat,
 * combatant, candidate)`, executeSustain with the normal Sustain deps), spending no action. The pinned text and the
 * candidate are re-checked first, so a record that capped, lapsed or lost its targets since the offer sustains nothing.
 * args: { combat, reactor, ctx: { item, entry, abilitySlug } }.
 */
export async function executeTurnStartSustain({ combat, reactor, ctx = {} }, deps) {
  if (!live(reactor)) return NOT_PERFORMED;
  const entry = matchTriggerEntry(getTriggerTable(), ctx.item);
  if (!entry || entry.key !== ctx.entry?.key || entry.trigger !== "turnStart") return NOT_PERFORMED;
  const candidate = sustainCandidatesFor(combat, reactor.actor).find((c) => c.abilitySlug === ctx.abilitySlug);
  if (!candidate) return NOT_PERFORMED;
  const result = await deps.executeSustain(combat, reactor, candidate);
  return result?.performed ? { ...result, tone: result.tone ?? "success" } : NOT_PERFORMED;
}

/**
 * Unleash Psyche (#2845): the pinned row is re-matched here (the executor in unleash-psyche.mjs imports no table), then it runs with
 * `deps.psyche` (the combat core's collaborators). args: { combat, reactor, ctx: { item, entry } }.
 */
export async function executeTurnStartPsyche({ combat, reactor, ctx = {} }, deps) {
  if (!live(reactor)) return NOT_PERFORMED;
  const entry = matchTriggerEntry(getTriggerTable(), ctx.item);
  if (!entry || entry.key !== ctx.entry?.key || entry.trigger !== "turnStart" || !entry.psyche) return NOT_PERFORMED;
  return executeUnleashPsyche({ combat, reactor, item: ctx.item, entry }, deps.psyche);
}

/**
 * The Tide Giant's Cloak of High Tide (#3729): at the start of the giant's turn the cloak turns on if it is off and ends if it is on, through pf2e's own
 * roll-option toggle (cloak-of-high-tide.mjs). The pinned row is re-matched here, so a changed text does nothing. A free automatic effect: no action.
 * args: { combat, reactor, ctx: { item, entry } }.
 */
export async function executeTurnStartCloak({ reactor, ctx = {} }) {
  if (!live(reactor)) return NOT_PERFORMED;
  const entry = matchTriggerEntry(getTriggerTable(), ctx.item);
  if (!entry || entry.key !== ctx.entry?.key || entry.trigger !== "turnStart" || entry.cloak !== true) return NOT_PERFORMED;
  const flipped = await flipCloak(reactor, ctx.item);
  if (!flipped) return NOT_PERFORMED;
  return {
    performed: true, tone: "success",
    text: flipped.on ? "activates their cloak of high tide" : "ends their cloak of high tide",
    gmNote: `${reactor.name}'s cloak of high tide: ${flipped.on ? "active" : "ended"}`,
  };
}

const EXECUTORS = { turnStartStance: executeTurnStartStance, turnStartSustain: executeTurnStartSustain, unleashPsyche: executeTurnStartPsyche, cloakOfHighTide: executeTurnStartCloak };

/**
 * `ownDeps` (the combat core's own-event deps) with `execute` taking the two turn-start kinds here and handing every other
 * kind to the core's own execute. A failing executor is logged and reports nothing performed.
 */
export function withTurnStartExecutors(ownDeps, deps) {
  return {
    ...ownDeps,
    execute: async (combat, chosen, decision) => {
      const run = EXECUTORS[chosen?.def?.kind];
      if (!run) return ownDeps.execute(combat, chosen, decision);
      try {
        return await run({ combat, reactor: chosen.reactor, ctx: chosen.ctx ?? {} }, deps);
      } catch (err) {
        console.error(`${MODULE_ID} | #2166: ${chosen.def.label} failed:`, err?.message ?? err);
        return NOT_PERFORMED;
      }
    },
  };
}
