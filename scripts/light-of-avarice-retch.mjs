/**
 * #2353: recovering from Light of Avarice. "Recovering from the sickness requires a successful Will DC 29 save instead of a
 * Fortitude save. Ending the sickness this way ends the slowed condition and makes the creature temporarily immune to Light of
 * Avarice for 24 hours." The Sickened condition's retch rule (pf2e conditions pack): a single action retching, "reduce your
 * sickened value by 1 (or by 2 on a critical success)", the Fortitude save replaced by Will DC 29. "Ending the sickness" is read
 * as Sickened reaching 0 through the retch (dispatcher ruling): only then does the Slowed end and the immunity start. A creature
 * that has two glowing items has one sickness, so one retch lowers every one of its effects together.
 *
 * Only an AI creature is offered the Retch (players retch by hand: the cast's card says so). The Sickened value lives in the
 * effect's `badge-value` alteration, and a rewritten alteration is not a verified way to change the prepared condition, so the
 * new value is a fresh effect (created first, then the old one deleted) under the actor's lock (live-risk note, plan Task 2 Step 1).
 * Imports no combat module (#2388); the save is `deps.rollSaveWithReactions`.
 */
import { EFFECT_FLAG, LOA, MODULE_ID, asArray, conditionEffectSource, immunityEffectSource, lightEffectsOn, readFlag } from "./light-of-avarice.mjs";
import { withActorLock } from "./light-of-avarice-conditions.mjs";

const TAG = `${MODULE_ID} | #2353:`;
export const RETCH_ID = "retch:lightOfAvarice";

const DROP = { criticalSuccess: 2, success: 1 };

/** The Sickened value after a retch: success -1, critical success -2, failure and critical failure 0; never below 0. */
export function retchOutcome(outcome, sickenedValue) {
  if (!Number.isFinite(sickenedValue)) return { newValue: sickenedValue };
  return { newValue: Math.max(0, sickenedValue - (DROP[outcome] ?? 0)) };
}

const flagOf = (effect) => readFlag(effect, EFFECT_FLAG) ?? {};
const valueOf = (effect) => (Number.isFinite(flagOf(effect).sickenedValue) ? flagOf(effect).sickenedValue : LOA.sickened);
/** The creature's Sickened value from this ability: the highest of its effects (PF2e takes the highest of one condition). */
const currentValue = (effects) => Math.max(0, ...effects.map(valueOf));
const dcOf = (effects) => (Number.isFinite(flagOf(effects[0]).retchDc) ? flagOf(effects[0]).retchDc : LOA.retchDc);

/**
 * Adds the 1-action Retch (before End turn) for an AI creature that carries a Light of Avarice effect and has an action to spend.
 * Never offered to a player-owned creature. Never throws.
 */
export function withRetchCandidates(list, combat, combatant, actionsRemaining) {
  try {
    if (!(actionsRemaining >= 1)) return list;
    const actor = combatant?.actor;
    if (!actor || actor.hasPlayerOwner === true) return list;
    const effects = lightEffectsOn(actor);
    if (!effects.length) return list;
    const dc = dcOf(effects);
    const candidate = {
      id: RETCH_ID,
      type: "retch",
      slug: "retch-light-of-avarice",
      name: "Retch",
      cost: 1,
      dc,
      summary: `Retch away the sickness from Light of Avarice (Will DC ${dc}; a success reduces Sickened by 1, a critical success by 2) (1 action)`,
    };
    const end = list.findIndex((c) => c.type === "endTurn");
    return end < 0 ? [...list, candidate] : [...list.slice(0, end), candidate, ...list.slice(end)];
  } catch (err) {
    console.error(`${TAG} building the Retch candidate failed:`, err?.message ?? err);
    return list;
  }
}

/** Rewrites the creature's effects to `newValue` (fresh effects first, then the old ones deleted). Throws when the new ones cannot be made. */
async function lowerTo(actor, effects, newValue) {
  const sources = effects.map((e) => {
    const f = flagOf(e);
    const item = asArray(actor.items).find((i) => i?.id === f.itemId) ?? { id: f.itemId, name: String(e.name ?? "").replace(/^Effect: Light of Avarice \((.*)\)$/, "$1") };
    return conditionEffectSource({ item, sourceTokenId: f.sourceTokenId, sickenedValue: newValue, retchDc: f.retchDc ?? LOA.retchDc, holderName: actor.name ?? null, touched: f.touched === true });
  });
  await actor.createEmbeddedDocuments("Item", sources);
  await actor.deleteEmbeddedDocuments("Item", effects.map((e) => e.id));
}

/**
 * The Retch: one Will save against the effect's own DC for the creature itself, then the Sickened rule. `performed: false` (the
 * action stays unspent) with no effect to retch away, no save to roll, or a rewrite that could not be made. A failed save spends the
 * action and changes nothing. Reaching 0 deletes the effects (the Slowed ends with them) and grants the 24-hour immunity.
 * `deps`: `{ rollSaveWithReactions(combat, source, target, slug, dc), worldTime() }`. Never throws.
 */
export async function executeRetch(combat, combatant, deps) {
  const actor = combatant?.actor;
  try {
    const first = lightEffectsOn(actor);
    if (!first.length) return { performed: false };
    const outcome = await deps.rollSaveWithReactions(combat, combatant, combatant, "will", dcOf(first));
    if (outcome == null) return { performed: false };
    return await withActorLock(actor, async () => {
      const effects = lightEffectsOn(actor);
      const name = combatant.name ?? actor.name ?? "The creature";
      if (!effects.length) return { performed: true, attacks: 0, text: `${name} is no longer sickened by Light of Avarice`, tone: "neutral" };
      const before = currentValue(effects);
      const { newValue } = retchOutcome(outcome, before);
      if (newValue === before) return { performed: true, attacks: 0, text: `${name} retches but the sickness holds (Sickened ${before})`, tone: "neutral" };
      if (newValue > 0) {
        await lowerTo(actor, effects, newValue);
        return { performed: true, attacks: 0, text: `${name} retches: Sickened ${newValue}, still Slowed ${LOA.slowed}`, tone: "success" };
      }
      await actor.deleteEmbeddedDocuments("Item", effects.map((e) => e.id));
      let note = `${name} retches up the sickness: Sickened and Slowed end, and it is immune to Light of Avarice for ${LOA.immunityHours} hours`;
      try {
        const now = deps.worldTime ? deps.worldTime() : globalThis.game?.time?.worldTime;
        await actor.createEmbeddedDocuments("Item", [immunityEffectSource({ worldTime: now })]);
      } catch (err) {
        console.error(`${TAG} granting the immunity failed:`, err?.message ?? err);
        note += " (the immunity effect could not be created: add it by hand)";
      }
      return { performed: true, attacks: 0, text: note, tone: "success" };
    });
  } catch (err) {
    console.error(`${TAG} retching failed:`, err?.message ?? err);
    return { performed: false };
  }
}
