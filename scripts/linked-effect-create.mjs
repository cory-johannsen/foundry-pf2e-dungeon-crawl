/**
 * #3272: the one funnel a self-effect family creates its linked effect through. Foundry-free: the target's live effects are read from
 * `target.itemTypes.effect`, and the create and refresh calls are injectable (`deps`), so it runs under test without a world.
 *
 * Immediately before creating, it re-reads the target's effects and refreshes a copy from the same source (or name) instead of adding a
 * second (the offer-time "already has it" check is the AI's quality gate; a second +2 circumstance bonus does not stack and only leaves a
 * duplicate document). After creating it verifies the item exists: pf2e resolves `[]` and silently drops an effect the actor is immune
 * to, which is `created: false, reason: "dropped"`, never a success (#3445's false success). It never throws.
 *
 * Per-target only: which actors get the effect (a troop's other segments) is the caller's (`createOnEachSegment`, #3047/#3445).
 */
import { effectIsLinked, linkedEffectSourceOf } from "./linked-effect.mjs";

const effectsOf = (target) => Array.from(target?.itemTypes?.effect ?? []);
const keyOf = (target) => target?.uuid ?? target;

/** The default refresh: restart the existing copy's clock from the new source (start and duration); everything else on it stays. */
async function restartDuration(existing, source) {
  const system = {};
  if (source?.system?.start !== undefined) system.start = source.system.start;
  if (source?.system?.duration !== undefined) system.duration = source.system.duration;
  if (Object.keys(system).length) await existing.update?.({ system });
}

/** One call at a time per target, so two uses racing for one actor see each other's item (the second one refreshes). */
const tails = new Map();

/**
 * @param target actor (live, with `itemTypes.effect`)
 * @param source the item creation data the caller built
 * @param opts `{ uuid, name, refresh = true }`: the pack entry's uuid and name that identify "the same effect"; `refresh: false` skips the
 *   look-up and always creates (a caller that swaps its own previous copy afterwards, such as a parry, wants that)
 * @param deps `{ create(target, source) -> docs, refreshExisting(existing, source) }`, both optional
 * @returns `{ created, refreshed, effectId?, reason? }`; `reason` is "refreshed", "dropped" or "error"
 */
export function createLinkedEffect(target, source, { uuid = null, name = null, refresh = true } = {}, deps = {}) {
  const key = keyOf(target);
  const run = (tails.get(key) ?? Promise.resolve()).then(() => attempt(target, source, { uuid, name, refresh }, deps));
  const tail = run.finally(() => { if (tails.get(key) === tail) tails.delete(key); });
  tails.set(key, tail);
  return run;
}

async function attempt(target, source, { uuid, name, refresh }, deps) {
  try {
    if (refresh) {
      const existing = effectsOf(target).find((e) => effectIsLinked(e, uuid, name));
      if (existing) {
        await (deps.refreshExisting ?? restartDuration)(existing, source);
        return { created: false, refreshed: true, effectId: existing.id, reason: "refreshed" };
      }
    }
    const made = await (deps.create ?? ((t, s) => t.createEmbeddedDocuments("Item", [s])))(target, source);
    const doc = Array.isArray(made) ? made[0] : made;
    if (!doc) return { created: false, refreshed: false, reason: "dropped" };
    const live = target?.itemTypes?.effect;
    if (live && doc.id != null && !effectsOf(target).some((e) => e.id === doc.id)) return { created: false, refreshed: false, reason: "dropped" };
    return { created: true, refreshed: false, effectId: doc.id };
  } catch (err) {
    console.error(`pf2e-dungeon-crawl | #3272: creating a linked effect failed:`, err?.message ?? err);
    return { created: false, refreshed: false, reason: "error" };
  }
}

/** True when a funnel result means the target now has the effect (made now or refreshed). */
export const hasLinkedEffect = (result) => !!result && (result.created === true || result.refreshed === true);

/** The uuid and name that identify a built source as "the same effect" (its compendium source when it has one, always its name). */
export const linkedIdentityOf = (source) => ({ uuid: linkedEffectSourceOf(source), name: source?.name ?? null });
