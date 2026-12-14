/**
 * #2353: the conditions of Light of Avarice. "Any non-demon is Sickened 2 and Slowed 1 as long as it holds, wears, or touches a
 * glowing item": one module effect per (creature, glowing item), derived from where the item is and reconciled on every change
 * (an item's equipped state or glow flag changing, an item arriving on or leaving an actor), and removed when the glow expires on
 * the first of three clocks: world time reaching the flag's expiry, the combat's round reaching its expiry round, the combat being
 * deleted (the same three as #2334's mundane item). Ending any of these (removing, dropping, expiry) grants no immunity: only the
 * Will DC 29 retch does (light-of-avarice-retch.mjs). Active GM only.
 *
 * A leaf of the combat code: it imports no combat module (#2388). Every write is one Foundry call on the actor or the item passed in.
 */
import { EFFECT_FLAG, GLOW_FLAG, LOA, MODULE_ID, asArray, conditionEffectSource, glowOf, immunityOn, isDemon, isGlowing, isHolding, isPhysical, lightEffectsOn, readFlag } from "./light-of-avarice.mjs";

const TAG = `${MODULE_ID} | #2353:`;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

const locks = new Map();
/**
 * One lock per actor for every writer of its Light of Avarice effects (a reconcile, a retch's rewrite): a Foundry
 * `createEmbeddedDocuments` is not visible to a re-read until it resolves, so two overlapping passes would each create the same
 * effect. A promise chain per actor; a section never rejects (the chain survives a throw) and never takes the lock again.
 */
export function withActorLock(actor, section) {
  const key = actor?.uuid ?? actor?.id;
  if (!key) return section();
  const prev = locks.get(key) ?? Promise.resolve();
  const run = prev.then(section);
  const tail = run.then(() => {}, () => {});
  locks.set(key, tail);
  tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key);
  });
  return run;
}

const effectFlagOf = (effect) => readFlag(effect, EFFECT_FLAG);

/**
 * Brings `actor`'s effects in line with the items it holds: creates the missing effect for each live glowing item a non-demon,
 * non-immune creature holds or wears, and deletes the effect of an item no longer held or worn, no longer on the actor, no longer
 * glowing, or of a creature that is a demon or immune. `touched`: item ids just moved onto the actor (they count as touched even
 * if stowed); a touched effect stays until the item's equipped state changes (`reevaluate`: item ids whose touch is over).
 * Idempotent; a second effect for one item is dropped (the lowest Sickened value stays). Never throws. `{ applied, removed }`.
 */
export function reconcileActor(actor, now, { touched = [], reevaluate = [] } = {}) {
  return withActorLock(actor, async () => {
    const out = { applied: 0, removed: 0 };
    try {
      if (!actor || typeof actor.createEmbeddedDocuments !== "function" || typeof actor.deleteEmbeddedDocuments !== "function") return out;
      const effects = lightEffectsOn(actor);
      const byItem = new Map();
      for (const effect of effects) {
        const itemId = effectFlagOf(effect)?.itemId;
        byItem.set(itemId, [...(byItem.get(itemId) ?? []), effect]);
      }
      const wanted = new Map();
      if (!isDemon(actor) && !immunityOn(actor)) {
        for (const item of asArray(actor.items)) {
          if (!isPhysical(item) || !isGlowing(item, now)) continue;
          const keptTouch = !reevaluate.includes(item.id) && (byItem.get(item.id) ?? []).some((e) => effectFlagOf(e)?.touched === true);
          const touch = touched.includes(item.id) || keptTouch;
          if (isHolding(item) || touch) wanted.set(item.id, { item, touch });
        }
      }
      const drop = [];
      for (const [itemId, list] of byItem) {
        if (!wanted.has(itemId)) {
          drop.push(...list);
          continue;
        }
        const [, ...extra] = [...list].sort((a, b) => (effectFlagOf(a)?.sickenedValue ?? LOA.sickened) - (effectFlagOf(b)?.sickenedValue ?? LOA.sickened));
        drop.push(...extra);
      }
      if (drop.length) {
        try {
          await actor.deleteEmbeddedDocuments("Item", drop.map((e) => e.id));
          out.removed += drop.length;
        } catch (err) {
          console.error(`${TAG} removing Light of Avarice effects failed:`, err?.message ?? err);
        }
      }
      const create = [];
      for (const [itemId, { item, touch }] of wanted) {
        if (byItem.has(itemId)) continue;
        create.push(conditionEffectSource({ item, sourceTokenId: glowOf(item)?.sourceTokenId ?? null, sickenedValue: LOA.sickened, retchDc: LOA.retchDc, holderName: actor.name ?? null, touched: touch && !isHolding(item) }));
      }
      if (create.length) {
        try {
          await actor.createEmbeddedDocuments("Item", create);
          out.applied += create.length;
        } catch (err) {
          console.error(`${TAG} applying Light of Avarice effects failed:`, err?.message ?? err);
        }
      }
    } catch (err) {
      console.error(`${TAG} reconciling an actor failed:`, err?.message ?? err);
    }
    return out;
  });
}

/** Whether the glow `flag` is due: world time at its expiry, or (in `combatId`) the round at its expiry round or `force`. */
function glowIsDue(flag, now, { round, combatId, force }) {
  if (isNum(flag.expiresAtWorldTime) && isNum(now) && flag.expiresAtWorldTime <= now) return true;
  if (combatId == null || flag.combatId !== combatId) return false;
  if (force) return true;
  return isNum(round) && isNum(flag.expiresAtRound) && flag.expiresAtRound <= round;
}

async function unsetGlow(item) {
  if (typeof item.unsetFlag === "function") await item.unsetFlag(MODULE_ID, GLOW_FLAG);
  else await item.update({ [`flags.${MODULE_ID}.-=${GLOW_FLAG}`]: null });
}

/**
 * Removes every due glow flag on the token actors of `scenes` and on `actors`, then reconciles each actor that lost one or carries
 * an effect (the effects end with no immunity). Never throws (a deleted item, token or actor is skipped, a failed write warns).
 * Returns how many glows were removed.
 */
export async function sweepGlows(scenes, now, { round, combatId, force = false, actors = [] } = {}) {
  const seen = new Set();
  const holders = [];
  const add = (actor) => {
    if (!actor || seen.has(actor)) return;
    seen.add(actor);
    holders.push(actor);
  };
  for (const scene of asArray(scenes)) {
    for (const token of asArray(scene?.tokens)) {
      try {
        add(token?.actor);
      } catch (err) {
        console.warn(`${TAG} reading a token failed:`, err?.message);
      }
    }
  }
  for (const actor of asArray(actors)) add(actor);
  let removed = 0;
  for (const actor of holders) {
    try {
      let lost = false;
      for (const item of asArray(actor.items)) {
        try {
          const flag = glowOf(item);
          if (!flag || !glowIsDue(flag, now, { round, combatId, force })) continue;
          await unsetGlow(item);
          removed += 1;
          lost = true;
        } catch (err) {
          console.warn(`${TAG} ending an item's glow failed:`, err?.message);
        }
      }
      if (lost || lightEffectsOn(actor).length) await reconcileActor(actor, now);
    } catch (err) {
      console.warn(`${TAG} sweeping an actor failed:`, err?.message);
    }
  }
  return removed;
}

const defaultScenes = () => Array.from(globalThis.game?.scenes ?? []);
const defaultActors = () => Array.from(globalThis.game?.actors ?? []);
const defaultTime = () => globalThis.game?.time?.worldTime;

/**
 * Registers the triggers (active GM client only; called once from module.mjs): `updateItem` (an equipped-state or glow-flag
 * change), `createItem` and `deleteItem` of a physical item, `updateWorldTime` (the glow's own clock), `updateCombat` on a round
 * change and `deleteCombat` (every glow of that combat).
 */
export function registerLightOfAvariceHooks(Hooks, isActiveGM = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM, { scenes = defaultScenes, actors = defaultActors, worldTime = defaultTime } = {}) {
  const guarded = (fn) => async (...args) => {
    if (!isActiveGM()) return;
    try {
      await fn(...args);
    } catch (err) {
      console.error(`${TAG} a Light of Avarice trigger failed:`, err?.message ?? err);
    }
  };
  Hooks.on("updateItem", guarded(async (item, changes) => {
    if (!item || item.type === "effect" || !item.parent) return;
    const equipped = changes?.system?.equipped !== undefined || changes?.["system.equipped"] !== undefined;
    const glow = changes?.flags?.[MODULE_ID]?.[GLOW_FLAG] !== undefined || changes?.flags?.[MODULE_ID]?.[`-=${GLOW_FLAG}`] !== undefined;
    if (!equipped && !glow) return;
    await reconcileActor(item.parent, worldTime(), equipped ? { reevaluate: [item.id] } : {});
  }));
  Hooks.on("createItem", guarded(async (item) => {
    if (!item?.parent || !isPhysical(item)) return;
    if (!isGlowing(item, worldTime())) return;
    await reconcileActor(item.parent, worldTime(), { touched: [item.id] });
  }));
  Hooks.on("deleteItem", guarded(async (item) => {
    if (!item?.parent || !isPhysical(item)) return;
    await reconcileActor(item.parent, worldTime());
  }));
  Hooks.on("updateWorldTime", guarded(async (newTime) => {
    await sweepGlows(scenes(), newTime, { actors: actors() });
  }));
  Hooks.on("updateCombat", guarded(async (combat, changes) => {
    if (changes?.round === undefined) return;
    await sweepGlows([combat?.scene], worldTime(), { round: combat?.round, combatId: combat?.id, actors: actors() });
  }));
  Hooks.on("deleteCombat", guarded(async (combat) => {
    await sweepGlows([combat?.scene], worldTime(), { combatId: combat?.id, force: true, actors: actors() });
  }));
}
