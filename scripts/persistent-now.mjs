/**
 * #3600: a creature takes its persistent damage NOW, outside its turn end (Tissue Siphon: "take damage from their persistent bleed damage, even though it
 * isn't the end of their turn"; Wound Thief: "immediately take damage equal to its persistent bleed value"). No new damage code: the roll, the posted card,
 * resistance and immunity are the system's. pf2e 8.7.2 `ConditionPF2e#onEndTurn({ token })` clones the condition's own persistent DamageRoll
 * (`system.persistent.damage`, built with `evaluatePersistent: true`) and posts it as a chat message (flags.pf2e.origin.uuid = the condition's uuid) but applies
 * no HP by itself: the system's chat-card "apply damage" button does. This helper therefore calls `onEndTurn`, finds the message it posted by that origin uuid
 * and applies THAT roll with `actor.applyDamage` (the evaluated persistent instances count as ordinary damage, pf2e DamageRoll: `persistent &&
 * !evaluatePersistent -> 0`), so the card the table sees and the damage taken are one roll. The condition stays and still ticks at its real end of turn.
 * `deps.autoApplied` (default false) says a world where the tick card applies itself: then only the HP change is read.
 *
 * Pure of Foundry imports: the message log, the dice and the recovery flat check are read through `deps` or the condition itself.
 */
import { troopConditions } from "./troop-segments.mjs"; // #3480

const hpTotal = (actor) => {
  const hp = actor?.system?.attributes?.hp;
  return (Number(hp?.value) || 0) + (Number.isFinite(hp?.temp) ? hp.temp : 0);
};

/** The active persistent-damage condition items of `actor` (a troop: of every segment) whose damage type is in `types`. Unreadable: []. */
export function persistentConditionsOf(actor, types) {
  const wanted = new Set(types ?? []);
  return troopConditions(actor).filter((c) => c?.slug === "persistent-damage" && c.active !== false && wanted.has(c.system?.persistent?.damageType));
}

const messageLog = () => Array.from(globalThis.game?.messages?.contents ?? globalThis.game?.messages ?? []);

/** The newest chat message `condition#onEndTurn` posted (its origin uuid is the condition's own) among those after the first `skip`, or null. An older tick of the same condition is never reused. */
function postedTick(condition, skip, deps) {
  if (typeof deps.findTick === "function") return deps.findTick(condition) ?? null;
  const all = messageLog();
  for (let i = all.length - 1; i >= skip; i -= 1) if (all[i]?.flags?.pf2e?.origin?.uuid === condition.uuid) return all[i];
  return null;
}

/**
 * Makes `actor` take its persistent `types` damage now. For each matching condition: the system's own `onEndTurn({ token })` posts the tick, the posted roll
 * is applied with `actor.applyDamage({ damage, token })` and `taken` is the HP and temp HP actually lost (read before and after, so resistance applies).
 * `withRecovery` (default false: the texts say only "take the damage") also rolls the condition's DC 15 flat check (`rollRecovery`). Returns
 * `{ ticks: [{ type, formula, taken }], total }`; a creature with no such condition (or immune: it never gets one) returns `{ ticks: [], total: 0 }`.
 * Never throws: a failing tick is skipped with what was already taken kept (`failed` lists the types).
 * `deps`: `findTick(condition)` (default: the message log), `autoApplied` (default false).
 */
export async function applyPersistentNow(actor, { types, token = null, withRecovery = false, deps = {} } = {}) {
  const ticks = [];
  const failed = [];
  let conditions = [];
  try {
    conditions = persistentConditionsOf(actor, types);
  } catch {
    conditions = [];
  }
  for (const condition of conditions) {
    const type = condition.system.persistent.damageType;
    const formula = String(condition.system.persistent.formula ?? "");
    try {
      const before = hpTotal(actor);
      const seen = messageLog().length;
      await condition.onEndTurn({ token });
      if (deps.autoApplied !== true) {
        const message = postedTick(condition, seen, deps);
        const roll = message?.rolls?.[0] ?? null;
        if (!roll) throw new Error("the posted tick could not be found");
        await actor.applyDamage({ damage: roll, token: token ?? actor.token ?? undefined });
      }
      ticks.push({ type, formula, taken: Math.max(0, before - hpTotal(actor)) });
      if (withRecovery) await condition.rollRecovery();
    } catch (err) {
      failed.push(type);
      console.error(`pf2e-dungeon-crawl | #3600: applying ${type} persistent damage now failed:`, err?.message ?? err);
    }
  }
  return { ticks, total: ticks.reduce((sum, t) => sum + t.taken, 0), ...(failed.length ? { failed } : {}) };
}

const DICE = /^\s*(\d+)d(\d+)\s*(?:([+-])\s*(\d+))?\s*$/;
/** Default dice: an `NdM(+/-K)` formula rolled with Math.random; anything else is 0. */
function defaultRoll(formula) {
  const m = DICE.exec(String(formula ?? ""));
  if (!m) return 0;
  let sum = m[3] === "-" ? -Number(m[4] ?? 0) : Number(m[4] ?? 0);
  for (let i = 0; i < Number(m[1]); i += 1) sum += 1 + Math.floor(Math.random() * Number(m[2]));
  return Math.max(0, sum);
}

/**
 * The amount the creature's persistent `type` damage rolls to now, WITHOUT applying it (Blood Siphon: "damage equal to the persistent bleed amount", taken
 * through a basic save): the rolled `system.persistent.formula` of its active condition, 0 when it has none. `deps.rollDice(formula)` (default
 * Math.random dice). Several conditions of one type cannot coexist in pf2e (one per type), so the first is read. Never throws.
 */
export function persistentAmountNow(actor, type, { rollDice = defaultRoll } = {}) {
  try {
    const [condition] = persistentConditionsOf(actor, [type]);
    return condition ? Math.max(0, Number(rollDice(String(condition.system.persistent.formula))) || 0) : 0;
  } catch {
    return 0;
  }
}
